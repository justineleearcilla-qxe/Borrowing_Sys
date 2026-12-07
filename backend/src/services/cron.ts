import { prisma } from '../lib/prisma'
import { sendMail } from './mailer'
import { lockItemForHold, pendingHoldCutoff } from './hold'
import { expireStaleOffers, releaseSlot } from './waitlist'
import {
  applyCreditPenalty,
  CREDITS_PER_PENALTY_POINT,
  MISSED_PICKUP_PENALTY_POINTS,
} from './credits'

const REMINDER_WINDOW_HOURS = 48
const PICKUP_TIME_ZONE = 'Asia/Manila'
// A reservation that is not collected this long after its reserved pickup
// date is released back into the pool.
const RESERVATION_GRACE_DAYS = 1
const DAY_MS = 24 * 60 * 60 * 1000

/** Current school calendar date, represented as a UTC date-only value. */
export function schoolDateCutoff(now: Date = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: PICKUP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const datePart = (type: 'year' | 'month' | 'day'): number => {
    const value = parts.find((part) => part.type === type)?.value
    if (!value) throw new Error(`Could not determine ${type} in ${PICKUP_TIME_ZONE}`)
    return Number(value)
  }
  const year = datePart('year')
  const month = datePart('month')
  const day = datePart('day')
  if (![year, month, day].every(Number.isInteger)) {
    throw new Error(`Could not determine current date in ${PICKUP_TIME_ZONE}`)
  }
  return new Date(Date.UTC(year, month - 1, day))
}

/** Expires stale pending reservations and reservations past their pickup grace. */
export async function expireStaleReservations(now: Date = new Date()): Promise<number> {
  const pendingCutoff = pendingHoldCutoff(now)
  const pickupCutoff = new Date(now.getTime() - RESERVATION_GRACE_DAYS * DAY_MS)
  const candidates = await prisma.reservation.findMany({
    where: {
      status: { in: ['PENDING', 'APPROVED'] },
      OR: [
        { status: 'PENDING', createdAt: { lte: pendingCutoff } },
        { reservationDate: { lt: pickupCutoff } },
      ],
    },
    select: { itemId: true },
    distinct: ['itemId'],
  })
  if (candidates.length === 0) return 0

  let expiredCount = 0
  const itemIds = candidates.map((r) => r.itemId).sort((a, b) => a - b)
  for (const itemId of itemIds) {
    const count = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, itemId)
      const stalePending = await tx.reservation.updateMany({
        where: {
          itemId,
          status: 'PENDING',
          createdAt: { lte: pendingCutoff },
        },
        data: {
          status: 'EXPIRED',
          remarks: 'Automatically expired after three days without a decision.',
        },
      })
      const missedPickup = await tx.reservation.updateMany({
        where: {
          itemId,
          status: { in: ['PENDING', 'APPROVED'] },
          reservationDate: { lt: pickupCutoff },
        },
        data: {
          status: 'EXPIRED',
          remarks: 'Automatically expired after the pickup grace period.',
        },
      })
      return stalePending.count + missedPickup.count
    })
    expiredCount += count
    if (count > 0) await releaseSlot(itemId)
  }
  return expiredCount
}

/** Pending loan requests automatically release their date hold after 72 hours. */
export async function expireStalePendingLoans(now: Date = new Date()): Promise<number> {
  const cutoff = pendingHoldCutoff(now)
  const candidates = await prisma.loan.findMany({
    where: { status: 'PENDING', createdAt: { lte: cutoff } },
    select: { itemId: true },
    distinct: ['itemId'],
  })
  if (candidates.length === 0) return 0

  let expiredCount = 0
  const itemIds = candidates.map((r) => r.itemId).sort((a, b) => a - b)
  for (const itemId of itemIds) {
    const count = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, itemId)
      const expired = await tx.loan.updateMany({
        where: {
          itemId,
          status: 'PENDING',
          createdAt: { lte: cutoff },
        },
        data: {
          status: 'EXPIRED',
          remarks: 'Automatically expired after three days without a decision.',
        },
      })
      return expired.count
    })
    expiredCount += count
    if (count > 0) await releaseSlot(itemId)
  }
  return expiredCount
}

/** Expires one approved loan after its pickup date and records its no-show penalty. */
export async function expireApprovedLoanIfMissedPickup(
  loanId: number,
  now: Date = new Date(),
): Promise<boolean> {
  const cutoff = schoolDateCutoff(now)
  const candidate = await prisma.loan.findUnique({
    where: { id: loanId },
    select: { itemId: true },
  })
  if (!candidate) return false

  const expired = await prisma.$transaction(async (tx) => {
    await lockItemForHold(tx, candidate.itemId)
    const loan = await tx.loan.findUnique({
      where: { id: loanId },
      include: { user: true, item: true },
    })
    if (!loan || loan.status !== 'APPROVED' || loan.dateNeeded >= cutoff) {
      return null
    }

    const transitioned = await tx.loan.updateMany({
      where: {
        id: loanId,
        status: 'APPROVED',
        dateNeeded: { lt: cutoff },
      },
      data: {
        status: 'EXPIRED',
        remarks: 'Automatically expired after the pickup date passed without checkout.',
      },
    })
    if (transitioned.count !== 1) return null

    await tx.deskCode.updateMany({
      where: {
        loanId,
        action: 'CHECKOUT',
        usedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: now },
    })
    const penalty = await applyCreditPenalty(tx, {
      userId: loan.userId,
      loanId,
      reason: 'MISSED_PICKUP',
    })
    return { loan, ...penalty }
  })
  if (!expired) return false

  await releaseSlot(candidate.itemId)
  await sendMail(
    expired.user.email,
    'Approved request expired after missed pickup',
    `Dear ${expired.user.name},\n\nYour approved request for "${expired.loan.item.name}" (${expired.loan.item.code}) expired because it was not checked out by the end of the pickup date.\n\n${MISSED_PICKUP_PENALTY_POINTS} penalty point was added (${MISSED_PICKUP_PENALTY_POINTS * CREDITS_PER_PENALTY_POINT} credits). Your current penalty-point total is ${expired.user.penaltyPoints}.${expired.newlyBlacklisted ? '\n\nYour borrowing privileges have been suspended after reaching the blacklist threshold. Contact the equipment office to appeal.' : ''}\n\nEquipment Desk`,
  )
  return true
}

/** Expires all approved loan requests whose pickup date has passed. */
export async function expireUncollectedApprovedLoans(
  now: Date = new Date(),
): Promise<number> {
  const cutoff = schoolDateCutoff(now)
  const candidates = await prisma.loan.findMany({
    where: { status: 'APPROVED', dateNeeded: { lt: cutoff } },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  let expiredCount = 0
  for (const { id } of candidates) {
    if (await expireApprovedLoanIfMissedPickup(id, now)) expiredCount += 1
  }
  return expiredCount
}

/** Marks one borrowed loan overdue after its due date and records the penalty. */
export async function markBorrowedLoanOverdueIfDue(
  loanId: number,
  now: Date = new Date(),
): Promise<boolean> {
  const cutoff = schoolDateCutoff(now)
  const candidate = await prisma.loan.findUnique({
    where: { id: loanId },
    select: { itemId: true },
  })
  if (!candidate) return false

  const overdue = await prisma.$transaction(async (tx) => {
    await lockItemForHold(tx, candidate.itemId)
    const loan = await tx.loan.findUnique({
      where: { id: loanId },
      include: { user: true, item: true },
    })
    if (!loan || loan.status !== 'BORROWED' || loan.returnDate >= cutoff) {
      return null
    }

    const transitioned = await tx.loan.updateMany({
      where: { id: loanId, status: 'BORROWED', returnDate: { lt: cutoff } },
      data: { status: 'OVERDUE' },
    })
    if (transitioned.count !== 1) return null

    const penalty = await applyCreditPenalty(tx, {
      userId: loan.userId,
      loanId,
      reason: 'OVERDUE_RETURN',
    })
    return { loan, ...penalty }
  })
  if (!overdue) return false

  await sendMail(
    overdue.user.email,
    'Overdue equipment notice',
    `Dear ${overdue.user.name},\n\nThe following loan is now OVERDUE:\n\n  Item: ${overdue.loan.item.name} (${overdue.loan.item.code})\n  Quantity: ${overdue.loan.quantity}\n  Due date: ${overdue.loan.returnDate.toLocaleString()}\n\n${overdue.points} penalty points were added (${overdue.points * CREDITS_PER_PENALTY_POINT} credits). Your current penalty-point total is ${overdue.user.penaltyPoints}. Please return the equipment as soon as possible.${overdue.newlyBlacklisted ? '\n\nYour borrowing privileges have been suspended due to repeated borrowing violations. Contact the equipment office to appeal.' : ''}\n\nEquipment Desk`,
  )
  return true
}

export async function runMaintenanceSweep(): Promise<{ flagged: number; reminded: number; expired: number; loansExpired: number; missedPickupsExpired: number; offersExpired: number }> {
  const now = new Date()

  const expired = await expireStaleReservations(now)
  const loansExpired = await expireStalePendingLoans(now)
  const missedPickupsExpired = await expireUncollectedApprovedLoans(now)
  const offersExpired = await expireStaleOffers(now)

  const overdueCutoff = schoolDateCutoff(now)
  const dueLoans = await prisma.loan.findMany({
    where: { status: 'BORROWED', returnDate: { lt: overdueCutoff } },
    select: { id: true },
  })

  let flagged = 0
  for (const loan of dueLoans) {
    if (await markBorrowedLoanOverdueIfDue(loan.id, now)) flagged += 1
  }

  const reminderBefore = new Date(now.getTime() + REMINDER_WINDOW_HOURS * 60 * 60 * 1000)
  const reminders = await prisma.loan.findMany({
    where: { status: 'BORROWED', returnDate: { gte: now, lte: reminderBefore }, reminderSentAt: null },
    include: { user: true, item: true },
  })

  for (const loan of reminders) {
    await sendMail(
      loan.user.email,
      'Reminder: equipment due soon',
      `Dear ${loan.user.name},\n\nThis is a friendly reminder that the following equipment is due back within ${REMINDER_WINDOW_HOURS} hours:\n\n  Item: ${loan.item.name} (${loan.item.code})\n  Quantity: ${loan.quantity}\n  Due date: ${loan.returnDate.toLocaleString()}\n\nPlease return it on time to avoid penalty points.\n\nEquipment Desk`
    )
    await prisma.loan.update({ where: { id: loan.id }, data: { reminderSentAt: new Date() } })
  }

  if (flagged || reminders.length || expired || loansExpired || missedPickupsExpired || offersExpired) {
    console.log(
      `[cron] flagged ${flagged} overdue, sent ${reminders.length} reminders, expired ${expired} reservations, ${loansExpired} stale pending loans, ${missedPickupsExpired} missed pickups, and ${offersExpired} waitlist offers`,
    )
  }
  return { flagged, reminded: reminders.length, expired, loansExpired, missedPickupsExpired, offersExpired }
}

import { prisma } from '../lib/prisma'
import { sendMail } from './mailer'
import { lockItemForHold, pendingHoldCutoff } from './hold'
import { expireStaleOffers, releaseSlot } from './waitlist'

const PENALTY_PER_OFFENSE = 2
const BLACKLIST_THRESHOLD = 6
const REMINDER_WINDOW_HOURS = 48
// A reservation that is not collected this long after its reserved pickup
// date is released back into the pool.
const RESERVATION_GRACE_DAYS = 1
const DAY_MS = 24 * 60 * 60 * 1000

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

export async function runMaintenanceSweep(): Promise<{ flagged: number; reminded: number; expired: number; loansExpired: number; offersExpired: number }> {
  const now = new Date()

  const expired = await expireStaleReservations(now)
  const loansExpired = await expireStalePendingLoans(now)
  const offersExpired = await expireStaleOffers(now)

  const dueLoans = await prisma.loan.findMany({
    where: { status: 'BORROWED', returnDate: { lt: now } },
    include: { user: true, item: true },
  })

  let flagged = 0
  for (const loan of dueLoans) {
    const markedOverdue = await prisma.loan.updateMany({
      where: { id: loan.id, status: 'BORROWED', returnDate: { lt: now } },
      data: { status: 'OVERDUE' },
    })
    if (markedOverdue.count !== 1) continue
    flagged += 1
    const points = loan.user.penaltyPoints + PENALTY_PER_OFFENSE
    const blacklist = points >= BLACKLIST_THRESHOLD && !loan.user.isBlacklisted
    await prisma.user.update({
      where: { id: loan.userId },
      data: { penaltyPoints: points, ...(blacklist ? { isBlacklisted: true } : {}) },
    })
    await sendMail(
      loan.user.email,
      'Overdue equipment notice',
      `Dear ${loan.user.name},\n\nThe following loan is now OVERDUE:\n\n  Item: ${loan.item.name} (${loan.item.code})\n  Quantity: ${loan.quantity}\n  Due date: ${loan.returnDate.toLocaleString()}\n\nPenalty points: ${points}. Please return the equipment as soon as possible.${
        blacklist ? '\n\nYour borrowing privileges have been suspended due to repeated late returns. Contact the equipment office to restore access.' : ''
      }\n\nEquipment Desk`
    )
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

  if (flagged || reminders.length || expired || loansExpired || offersExpired) {
    console.log(
      `[cron] flagged ${flagged} overdue, sent ${reminders.length} reminders, expired ${expired} reservations and ${loansExpired} loan requests, expired ${offersExpired} waitlist offers`,
    )
  }
  return { flagged, reminded: reminders.length, expired, loansExpired, offersExpired }
}

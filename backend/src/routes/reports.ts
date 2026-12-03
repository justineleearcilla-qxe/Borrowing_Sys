import { Router } from 'express'
import ExcelJS from 'exceljs'
import PDFDocument from 'pdfkit'
import { prisma } from '../lib/prisma'
import { requireAuth, requireAdmin } from '../middleware/auth'
import { asyncHandler } from '../utils/http'

const router = Router()

async function buildSummary() {
  const [totalItems, totalUsers, totalCategories, pendingRequests, approvedRequests, borrowedCount, overdueCount, returnedCount, rejectedCount, damagedItems, lostLoans] =
    await Promise.all([
      prisma.item.count(),
      prisma.user.count(),
      prisma.category.count(),
      prisma.loan.count({ where: { status: 'PENDING' } }),
      prisma.loan.count({ where: { status: 'APPROVED' } }),
      prisma.loan.count({ where: { status: 'BORROWED' } }),
      prisma.loan.count({ where: { status: 'OVERDUE' } }),
      prisma.loan.count({ where: { status: 'RETURNED' } }),
      prisma.loan.count({ where: { status: 'REJECTED' } }),
      prisma.item.count({ where: { condition: 'DAMAGED' } }),
      prisma.loan.count({ where: { outcome: 'LOST' } }),
    ])
  return {
    totalItems,
    totalUsers,
    totalCategories,
    pendingRequests,
    approvedRequests,
    borrowedCount,
    overdueCount,
    returnedCount,
    rejectedCount,
    damagedItems,
    lostLoans,
  }
}

async function buildMostBorrowed() {
  const loans = await prisma.loan.findMany({
    where: { borrowedAt: { not: null } },
    include: { item: { include: { category: true } } },
  })
  const sums = new Map<number, { code: string; name: string; category: string; timesBorrowed: number; units: number }>()
  for (const loan of loans) {
    const entry =
      sums.get(loan.itemId) ??
      { code: loan.item.code, name: loan.item.name, category: loan.item.category.name, timesBorrowed: 0, units: 0 }
    entry.timesBorrowed += 1
    entry.units += loan.quantity
    sums.set(loan.itemId, entry)
  }
  return [...sums.values()].sort((a, b) => b.units - a.units || b.timesBorrowed - a.timesBorrowed).slice(0, 15)
}

async function buildByDepartment() {
  const loans = await prisma.loan.findMany({
    where: { status: { not: 'REJECTED' } },
    include: { user: true },
  })
  const sums = new Map<string, { requests: number; units: number }>()
  for (const loan of loans) {
    const dept = loan.user.department?.trim() || 'Unspecified'
    const entry = sums.get(dept) ?? { requests: 0, units: 0 }
    entry.requests += 1
    entry.units += loan.quantity
    sums.set(dept, entry)
  }
  return [...sums.entries()]
    .map(([department, v]) => ({ department, ...v }))
    .sort((a, b) => b.units - a.units)
}

async function buildDamageLoss() {
  const [incidents, damagedItems] = await Promise.all([
    prisma.loan.findMany({
      where: { outcome: { in: ['DAMAGED', 'LOST'] } },
      include: { user: true, item: true },
      orderBy: { returnedAt: 'desc' },
    }),
    prisma.item.findMany({
      where: { condition: 'DAMAGED' },
      include: { category: true },
      orderBy: { name: 'asc' },
    }),
  ])
  return {
    incidents: incidents.map(({ user, item, ...l }) => ({
      ...l,
      itemName: `${item.name} (${item.code})`,
      borrower: user.name,
      borrowerEmail: user.email,
    })),
    damagedItems: damagedItems.map(({ category, ...i }) => ({ ...i, categoryName: category.name })),
  }
}

router.get(
  '/summary',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => res.json(await buildSummary()))
)

router.get(
  '/most-borrowed',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => res.json(await buildMostBorrowed()))
)

router.get(
  '/by-department',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => res.json(await buildByDepartment()))
)

router.get(
  '/damage-loss',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => res.json(await buildDamageLoss()))
)

interface ReportColumn {
  header: string
  key: string
  width: number
  numFmt?: string
  alignment?: 'left' | 'center' | 'right'
}

const summaryLabels: Record<keyof Awaited<ReturnType<typeof buildSummary>>, string> = {
  totalItems: 'Total items',
  totalUsers: 'Total users',
  totalCategories: 'Total categories',
  pendingRequests: 'Pending requests',
  approvedRequests: 'Approved requests',
  borrowedCount: 'Currently borrowed',
  overdueCount: 'Overdue loans',
  returnedCount: 'Returned loans',
  rejectedCount: 'Rejected requests',
  damagedItems: 'Damaged items',
  lostLoans: 'Lost loans',
}

function addReportSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  title: string,
  generatedAt: Date,
  columns: ReportColumn[],
  rows: Array<Record<string, string | number | Date | null>>
) {
  const sheet = workbook.addWorksheet(name)
  sheet.columns = columns.map(({ key, width }) => ({ key, width }))
  sheet.views = [{ state: 'frozen', ySplit: 4, topLeftCell: 'A5', showGridLines: false }]
  sheet.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: '1:4',
    margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
  }
  sheet.headerFooter.oddFooter = '&LCollege Equipment Borrowing System&CPage &P of &N'
  sheet.mergeCells(1, 1, 1, columns.length)
  sheet.mergeCells(2, 1, 2, columns.length)

  const titleCell = sheet.getCell(1, 1)
  titleCell.value = title
  titleCell.font = { name: 'Calibri', size: 18, bold: true, color: { argb: 'FFFFFFFF' } }
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } }
  titleCell.alignment = { vertical: 'middle' }
  sheet.getRow(1).height = 36

  const subtitleCell = sheet.getCell(2, 1)
  subtitleCell.value = `College Equipment Borrowing System  |  Generated ${generatedAt.toLocaleString()}`
  subtitleCell.font = { name: 'Calibri', size: 10, color: { argb: 'FF475569' } }
  subtitleCell.alignment = { vertical: 'middle' }
  sheet.getRow(2).height = 22
  sheet.getRow(3).height = 8

  const header = sheet.addRow(columns.map((column) => column.header))
  header.height = 24
  header.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } }
    cell.alignment = { vertical: 'middle', wrapText: true }
    cell.border = { bottom: { style: 'thin', color: { argb: 'FF1E3A8A' } } }
  })

  if (rows.length === 0) {
    sheet.addRow({ [columns[0].key]: 'No records available' })
  } else {
    rows.forEach((row) => sheet.addRow(row))
  }

  for (let rowNumber = 5; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber)
    row.height = 21
    columns.forEach((column, index) => {
      const cell = row.getCell(index + 1)
      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF1F2937' } }
      cell.alignment = {
        vertical: 'middle',
        horizontal: column.alignment ?? (column.numFmt ? 'right' : 'left'),
        wrapText: true,
      }
      if (column.numFmt) cell.numFmt = column.numFmt
      if (rowNumber % 2 === 0) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } }
      }
      cell.border = { bottom: { style: 'hair', color: { argb: 'FFE2E8F0' } } }
      if (column.key === 'outcome' || column.key === 'condition') {
        const value = String(cell.value ?? '')
        if (value === 'LOST' || value === 'DAMAGED') {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFB45309' } }
        }
      }
    })
  }

  sheet.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: 4, column: columns.length },
  }
}

router.get(
  '/export/excel',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const generatedAt = new Date()
    const [summary, mostBorrowed, byDepartment, damageLoss] = await Promise.all([
      buildSummary(),
      buildMostBorrowed(),
      buildByDepartment(),
      buildDamageLoss(),
    ])

    const wb = new ExcelJS.Workbook()
    wb.creator = 'College Equipment Borrowing System'
    wb.created = generatedAt
    wb.modified = generatedAt
    wb.subject = 'Equipment borrowing activity and inventory incidents'
    wb.title = 'Equipment Borrowing Report'

    addReportSheet(
      wb,
      'Summary',
      'Equipment Borrowing Report',
      generatedAt,
      [
        { header: 'Metric', key: 'metric', width: 34 },
        { header: 'Value', key: 'value', width: 16, numFmt: '#,##0' },
      ],
      Object.entries(summary).map(([metric, value]) => ({ metric: summaryLabels[metric as keyof typeof summaryLabels], value }))
    )

    addReportSheet(
      wb,
      'Most Borrowed',
      'Most Borrowed Items',
      generatedAt,
      [
        { header: 'Code', key: 'code', width: 16 },
        { header: 'Item', key: 'name', width: 36 },
        { header: 'Category', key: 'category', width: 26 },
        { header: 'Times Borrowed', key: 'timesBorrowed', width: 18, numFmt: '#,##0' },
        { header: 'Units Borrowed', key: 'units', width: 18, numFmt: '#,##0' },
      ],
      mostBorrowed
    )

    addReportSheet(
      wb,
      'By Department',
      'Borrowing Frequency per Department',
      generatedAt,
      [
        { header: 'Department', key: 'department', width: 36 },
        { header: 'Requests', key: 'requests', width: 16, numFmt: '#,##0' },
        { header: 'Units Borrowed', key: 'units', width: 20, numFmt: '#,##0' },
      ],
      byDepartment
    )

    addReportSheet(
      wb,
      'Damage & Loss',
      'Damage & Loss Incidents',
      generatedAt,
      [
        { header: 'Loan ID', key: 'id', width: 12, numFmt: '#,##0' },
        { header: 'Item', key: 'itemName', width: 34 },
        { header: 'Borrower', key: 'borrower', width: 26 },
        { header: 'Borrower Email', key: 'borrowerEmail', width: 34 },
        { header: 'Outcome', key: 'outcome', width: 14 },
        { header: 'Returned At', key: 'returnedAt', width: 24, numFmt: 'mmm d, yyyy h:mm AM/PM' },
      ],
      damageLoss.incidents.map((incident) => ({
        ...incident,
        returnedAt: incident.returnedAt ? new Date(incident.returnedAt) : null,
      }))
    )

    addReportSheet(
      wb,
      'Damaged Inventory',
      'Items Currently Flagged as Damaged',
      generatedAt,
      [
        { header: 'Code', key: 'code', width: 18 },
        { header: 'Item', key: 'name', width: 36 },
        { header: 'Category', key: 'categoryName', width: 28 },
        { header: 'Condition', key: 'condition', width: 16 },
      ],
      damageLoss.damagedItems
    )

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="equipment-report-${generatedAt.toISOString().slice(0, 10)}.xlsx"`)
    await wb.xlsx.write(res)
    res.end()
  })
)

router.get(
  '/export/pdf',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const generatedAt = new Date()
    const [summary, mostBorrowed, byDepartment, damageLoss] = await Promise.all([
      buildSummary(),
      buildMostBorrowed(),
      buildByDepartment(),
      buildDamageLoss(),
    ])

    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margins: { top: 40, bottom: 48, left: 36, right: 36 },
      bufferPages: true,
      info: {
        Title: 'Equipment Borrowing Report',
        Author: 'College Equipment Borrowing System',
        Subject: 'Borrowing activity and inventory incidents',
      },
    })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="equipment-report-${generatedAt.toISOString().slice(0, 10)}.pdf"`)
    doc.pipe(res)

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right
    const contentBottom = () => doc.page.height - doc.page.margins.bottom
    const columns = (headers: string[], ratios: number[], alignments?: Array<'left' | 'center' | 'right'>) =>
      headers.map((header, index) => ({
        header,
        width: (ratios[index] / ratios.reduce((sum, ratio) => sum + ratio, 0)) * pageWidth,
        alignment: alignments?.[index] ?? 'left',
      }))

    const drawTable = (
      tableColumns: ReturnType<typeof columns>,
      rows: Array<Array<string | number | null>>,
      emptyMessage: string
    ) => {
      const headerHeight = 28
      const drawHeader = () => {
        const y = doc.y
        doc.save()
        doc.rect(doc.page.margins.left, y, pageWidth, headerHeight).fill('#1e3a8a')
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#ffffff')
        let x = doc.page.margins.left
        tableColumns.forEach((column) => {
          doc.text(column.header, x + 7, y + 8, {
            width: column.width - 14,
            height: headerHeight - 10,
            align: column.alignment,
            ellipsis: true,
          })
          x += column.width
        })
        doc.restore()
        doc.y = y + headerHeight
      }

      if (doc.y + headerHeight + 38 > contentBottom()) doc.addPage()
      drawHeader()
      if (rows.length === 0) {
        doc.font('Helvetica').fontSize(9).fillColor('#64748b').text(emptyMessage, doc.page.margins.left, doc.y + 8, {
          width: pageWidth,
          height: 18,
        })
        doc.y += 32
        return
      }

      rows.forEach((cells, rowIndex) => {
        doc.font('Helvetica').fontSize(8.5)
        const heights = cells.map((cell, index) =>
          doc.heightOfString(String(cell ?? ''), { width: tableColumns[index].width - 14, lineGap: 1 })
        )
        const maxRowHeight = contentBottom() - doc.page.margins.top - headerHeight
        const rowHeight = Math.min(maxRowHeight, Math.max(26, Math.max(...heights) + 12))
        if (doc.y + rowHeight > contentBottom()) {
          doc.addPage()
          drawHeader()
        }

        const y = doc.y
        doc.save()
        doc.rect(doc.page.margins.left, y, pageWidth, rowHeight).fill(rowIndex % 2 === 0 ? '#f1f5f9' : '#ffffff')
        let x = doc.page.margins.left
        cells.forEach((cell, index) => {
          doc.font('Helvetica').fontSize(8.5).fillColor('#1f2937').text(String(cell ?? ''), x + 7, y + 6, {
            width: tableColumns[index].width - 14,
            height: rowHeight - 10,
            align: tableColumns[index].alignment,
            ellipsis: true,
            lineGap: 1,
          })
          x += tableColumns[index].width
        })
        doc.moveTo(doc.page.margins.left, y + rowHeight)
          .lineTo(doc.page.margins.left + pageWidth, y + rowHeight)
          .strokeColor('#e2e8f0')
          .lineWidth(0.5)
          .stroke()
        doc.restore()
        doc.y = y + rowHeight
      })
    }

    const heading = (text: string) => {
      if (doc.y + 82 > contentBottom()) doc.addPage()
      doc.moveDown(0.8)
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#1e3a8a').text(text, {
        width: pageWidth,
      })
      doc.moveDown(0.35)
    }

    doc.save()
    doc.rect(doc.page.margins.left, doc.page.margins.top, pageWidth, 54).fill('#1e3a8a')
    doc.font('Helvetica-Bold').fontSize(19).fillColor('#ffffff').text('Equipment Borrowing Report', doc.page.margins.left + 16, doc.page.margins.top + 10)
    doc.font('Helvetica').fontSize(9).fillColor('#dbeafe').text(`Generated ${generatedAt.toLocaleString()}`, doc.page.margins.left + 16, doc.page.margins.top + 35)
    doc.restore()
    doc.y = doc.page.margins.top + 66

    heading('Summary')
    drawTable(
      columns(['Metric', 'Value'], [0.78, 0.22], ['left', 'right']),
      Object.entries(summary).map(([metric, value]) => [summaryLabels[metric as keyof typeof summaryLabels], value]),
      'No summary data available.'
    )

    heading('Most Borrowed Items')
    drawTable(
      columns(['Code', 'Item', 'Category', 'Times Borrowed', 'Units Borrowed'], [0.13, 0.29, 0.23, 0.18, 0.17], [
        'left',
        'left',
        'left',
        'right',
        'right',
      ]),
      mostBorrowed.map((item) => [item.code, item.name, item.category, item.timesBorrowed, item.units]),
      'No borrowing data available.'
    )

    heading('Borrowing Frequency per Department')
    drawTable(
      columns(['Department', 'Requests', 'Units Borrowed'], [0.54, 0.22, 0.24], ['left', 'right', 'right']),
      byDepartment.map((department) => [department.department, department.requests, department.units]),
      'No department data available.'
    )

    heading('Damage & Loss Incidents')
    drawTable(
      columns(['Loan ID', 'Item', 'Borrower', 'Borrower Email', 'Outcome', 'Returned At'], [0.08, 0.23, 0.17, 0.23, 0.12, 0.17]),
      damageLoss.incidents.map((incident) => [
        `#${incident.id}`,
        incident.itemName,
        incident.borrower,
        incident.borrowerEmail,
        incident.outcome ?? '',
        incident.returnedAt ? new Date(incident.returnedAt).toLocaleString() : '',
      ]),
      'No damage or loss incidents recorded.'
    )

    heading('Items Currently Flagged as Damaged')
    drawTable(
      columns(['Code', 'Item', 'Category', 'Condition'], [0.16, 0.36, 0.29, 0.19]),
      damageLoss.damagedItems.map((item) => [item.code, item.name, item.categoryName, item.condition]),
      'No items are currently flagged as damaged.'
    )

    const pageRange = doc.bufferedPageRange()
    for (let pageIndex = pageRange.start; pageIndex < pageRange.start + pageRange.count; pageIndex += 1) {
      doc.switchToPage(pageIndex)
      doc.font('Helvetica').fontSize(8).fillColor('#64748b').text(
        `College Equipment Borrowing System  |  Page ${pageIndex - pageRange.start + 1} of ${pageRange.count}`,
        doc.page.margins.left,
        doc.page.height - 28,
        { width: pageWidth, align: 'right', lineBreak: false }
      )
    }
    doc.end()
  })
)

export default router

import { useEffect, useMemo, useRef, useState } from 'react'
import { api, apiErrorMessage } from '../../api/client'
import type { Category, Item } from '../../types'
import { conditionTone, itemStatusTone } from '../../lib/format'
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from '../../components/ui'
import { CategoryIcon } from '../../components/CategoryIcon'
import { Icon } from '../../components/Icon'
import { formatDateTime } from '../../lib/format'

interface ItemLoanHistoryEntry {
  id: number
  borrowerName: string
  quantity: number
  borrowedAt: string
  returnedAt: string | null
  outcome: string | null
}

interface ItemLoanHistory {
  totalTimesBorrowed: number
  history: ItemLoanHistoryEntry[]
}

interface FormState {
  name: string
  categoryId: string
  department: string
  totalQuantity: string
  availableQuantity: string
  lowStockThreshold: string
  condition: string
  status: string
  description: string
}

const EMPTY_FORM: FormState = {
  name: '',
  categoryId: '',
  department: '',
  totalQuantity: '1',
  availableQuantity: '',
  lowStockThreshold: '1',
  condition: 'GOOD',
  status: 'AVAILABLE',
  description: '',
}

export default function AdminInventory() {
  const [items, setItems] = useState<Item[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Item | null>(null)
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState('')
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [historyItem, setHistoryItem] = useState<Item | null>(null)
  const [history, setHistory] = useState<ItemLoanHistory | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [deletingItem, setDeletingItem] = useState<Item | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  function load() {
    setLoading(true)
    Promise.all([api.get<Item[]>('/items'), api.get<Category[]>('/categories')])
      .then(([its, cats]) => {
        setItems(its.data)
        setCategories(cats.data)
      })
      .catch((e) => setError(apiErrorMessage(e)))
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  const filtered = useMemo(() => {
    if (!q) return items
    const needle = q.toLowerCase()
    return items.filter((i) => i.name.toLowerCase().includes(needle) || i.code.toLowerCase().includes(needle) || (i.department ?? '').toLowerCase().includes(needle))
  }, [items, q])

  function openCreate() {
    setForm({ ...EMPTY_FORM, categoryId: categories[0] ? String(categories[0].id) : '' })
    setFormError('')
    if (fileRef.current) fileRef.current.value = ''
    setCreating(true)
  }

  function openEdit(item: Item) {
    setFormError('')
    if (fileRef.current) fileRef.current.value = ''
    setForm({
      name: item.name,
      categoryId: String(item.categoryId),
      department: item.department ?? '',
      totalQuantity: String(item.totalQuantity),
      availableQuantity: String(item.availableQuantity),
      lowStockThreshold: String(item.lowStockThreshold),
      condition: item.condition,
      status: item.status,
      description: item.description ?? '',
    })
    setEditing(item)
  }

  async function save() {
    setSaving(true)
    setFormError('')
    try {
      const payload = {
        name: form.name,
        categoryId: Number(form.categoryId),
        department: form.department || undefined,
        totalQuantity: Number(form.totalQuantity),
        availableQuantity: form.availableQuantity === '' ? undefined : Number(form.availableQuantity),
        lowStockThreshold: Number(form.lowStockThreshold),
        condition: form.condition,
        status: form.status,
        description: form.description || undefined,
      }
      let savedItem: Item
      if (editing) {
        const response = await api.put<Item>(`/items/${editing.id}`, payload)
        savedItem = response.data
      } else {
        const response = await api.post<Item>('/items', payload)
        savedItem = response.data
      }

      const photo = fileRef.current?.files?.[0]
      if (photo) {
        const fd = new FormData()
        fd.append('image', photo)
        try {
          await api.post<Item>(`/items/${savedItem.id}/image`, fd)
        } catch (e) {
          setEditing(savedItem)
          setCreating(false)
          setFormError(`Item details were saved, but the photo could not be uploaded: ${apiErrorMessage(e)} Select the photo and save again to retry.`)
          load()
          return
        }
      }
      setEditing(null)
      setCreating(false)
      if (fileRef.current) fileRef.current.value = ''
      load()
    } catch (e) {
      setFormError(apiErrorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!deletingItem) return
    setDeleting(true)
    setDeleteError('')
    try {
      await api.delete(`/items/${deletingItem.id}`)
      setDeletingItem(null)
      load()
    } catch (e) {
      setDeleteError(apiErrorMessage(e))
    } finally {
      setDeleting(false)
    }
  }

  async function openHistory(item: Item) {
    setHistoryItem(item)
    setHistory(null)
    setHistoryError('')
    setHistoryLoading(true)
    try {
      const res = await api.get<ItemLoanHistory>(`/items/${item.id}/history`)
      setHistory(res.data)
    } catch (e) {
      setHistoryError(apiErrorMessage(e))
    } finally {
      setHistoryLoading(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Inventory Management"
        description="Add, edit and retire equipment, review borrowing history, and monitor stock."
        actions={
          <Button variant="secondary" onClick={openCreate}>
            <Icon name="plus" className="h-4 w-4" />
            Add item
          </Button>
        }
      />
      {error && (
        <div className="mb-4">
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      <Card className="mb-4 p-4">
        <div className="max-w-md">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, code or department..." />
        </div>
      </Card>

      <Card>
        <CardHeader title={`${filtered.length} item(s)`} />
        {loading ? (
          <div className="flex justify-center py-16 text-primary-800">
            <Spinner className="h-7 w-7" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No items found" hint="Adjust your search or add a new item." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-slate-200 bg-slate-50">
                <tr>
                  <th className="th">Item</th>
                  <th className="th">Category</th>
                  <th className="th">Department</th>
                  <th className="th">Availability</th>
                  <th className="th">Condition</th>
                  <th className="th">Status</th>
                  <th className="th">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => (
                  <tr key={item.id}>
                    <td className="td">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center bg-primary-50 text-primary-300">
                          {item.imageUrl ? <img src={item.imageUrl} alt="" className="h-full w-full object-cover" /> : <CategoryIcon slug={item.category.slug} className="h-5 w-5" />}
                        </div>
                        <div>
                          <p className="font-semibold text-slate-800">{item.name}</p>
                          <p className="font-mono text-[11px] text-slate-400">{item.code}</p>
                        </div>
                      </div>
                    </td>
                    <td className="td text-xs">{item.category.name}</td>
                    <td className="td text-xs">{item.department ?? '-'}</td>
                    <td className="td whitespace-nowrap text-xs tabular-nums">
                      {item.availableQuantity} / {item.totalQuantity}
                    </td>
                    <td className="td">
                      <Badge tone={conditionTone[item.condition] as never}>{item.condition}</Badge>
                    </td>
                    <td className="td">
                      <Badge tone={itemStatusTone[item.status] as never}>{item.status}</Badge>
                    </td>
                    <td className="td">
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={historyLoading}
                          onClick={() => void openHistory(item)}
                        >
                          History
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => openEdit(item)}>
                          <Icon name="edit" className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setDeleteError('')
                            setDeletingItem(item)
                          }}
                          aria-label={`Delete ${item.name}`}
                          title="Delete"
                        >
                          <Icon name="trash" className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={creating || Boolean(editing)}
        onClose={() => {
          if (saving) return
          setCreating(false)
          setEditing(null)
        }}
        title={editing ? `Edit ${editing.name}` : 'Add new item'}
        wide
        showCloseButton={false}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={saving}
              onClick={() => {
                setCreating(false)
                setEditing(null)
              }}
            >
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? 'Saving...' : 'Save item'}
            </Button>
          </>
        }
      >
        {formError && <Alert tone="error">{formError}</Alert>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. HD Projector" />
          </Field>
          <div className="select-accent-field">
            <Field label="Category">
              <Select value={form.categoryId} onChange={(e) => setForm((f) => ({ ...f, categoryId: e.target.value }))} className="select-accent">
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Department (optional)">
            <Input value={form.department} onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))} placeholder="e.g. Media Studies" />
          </Field>
          <Field label="Total quantity">
            <Input type="number" min={0} value={form.totalQuantity} onChange={(e) => setForm((f) => ({ ...f, totalQuantity: e.target.value }))} />
          </Field>
          <Field label="Available quantity">
            <Input type="number" min={0} value={form.availableQuantity} onChange={(e) => setForm((f) => ({ ...f, availableQuantity: e.target.value }))} placeholder="Defaults to total" />
          </Field>
          <Field label="Low-stock alert threshold">
            <Input
              type="number"
              min={0}
              step={1}
              required
              value={form.lowStockThreshold}
              onChange={(e) =>
                setForm((f) => ({ ...f, lowStockThreshold: e.target.value }))
              }
            />
          </Field>
          <div className="select-accent-field">
            <Field label="Condition">
              <Select value={form.condition} onChange={(e) => setForm((f) => ({ ...f, condition: e.target.value }))} className="select-accent">
                <option value="NEW">New</option>
                <option value="GOOD">Good</option>
                <option value="DAMAGED">Damaged</option>
              </Select>
            </Field>
          </div>
          <div className="select-accent-field">
            <Field label="Status">
              <Select value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))} className="select-accent">
                <option value="AVAILABLE">Available</option>
                <option value="MAINTENANCE">Under maintenance</option>
                <option value="RETIRED">Retired</option>
              </Select>
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Description (optional)">
              <Textarea value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
          </div>
          {(editing || creating) && (
            <div className="sm:col-span-2">
              <Field label="Photo">
                <div className="flex flex-wrap items-center gap-3">
                  <input ref={fileRef} type="file" accept="image/*" className="input cursor-pointer py-1.5 file:mr-3 file:rounded-md file:border-0 file:bg-primary-800 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-primary-700" />
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  JPG/PNG up to 5 MB. The photo will upload when you save the item.
                </p>
              </Field>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={deletingItem !== null}
        onClose={() => {
          if (!deleting) setDeletingItem(null)
        }}
        title="Delete inventory item?"
        showCloseButton={false}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={deleting}
              onClick={() => setDeletingItem(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={deleting || deletingItem === null}
              onClick={() => void confirmDelete()}
            >
              {deleting ? 'Deleting...' : 'Delete item'}
            </Button>
          </>
        }
      >
        {deleteError && <Alert tone="error">{deleteError}</Alert>}
        <p className="text-sm text-slate-600">
          Delete <span className="font-semibold text-slate-900">{deletingItem?.name}</span>
          {deletingItem && <span> ({deletingItem.code})</span>}? This action cannot be undone.
        </p>
      </Modal>

      <Modal
        open={Boolean(historyItem)}
        onClose={() => setHistoryItem(null)}
        title={`Borrowing history - ${historyItem?.name ?? ''}`}
        wide
      >
        {historyLoading ? (
          <div className="flex justify-center py-8 text-primary-800">
            <Spinner className="h-7 w-7" />
          </div>
        ) : historyError ? (
          <Alert tone="error">{historyError}</Alert>
        ) : history ? (
          <>
            <p className="text-sm font-semibold text-slate-700">
              Times borrowed:{" "}
              <span className="tabular-nums">{history.totalTimesBorrowed}</span>
            </p>
            {history.history.length === 0 ? (
              <EmptyState title="No checkout history yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px]">
                  <thead className="border-b border-slate-200 bg-slate-50">
                    <tr>
                      <th className="th">Borrower</th>
                      <th className="th">Quantity</th>
                      <th className="th">Borrowed</th>
                      <th className="th">Returned</th>
                      <th className="th">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {history.history.map((entry) => (
                      <tr key={entry.id}>
                        <td className="td font-medium">{entry.borrowerName}</td>
                        <td className="td tabular-nums">{entry.quantity}</td>
                        <td className="td whitespace-nowrap text-xs">
                          {formatDateTime(entry.borrowedAt)}
                        </td>
                        <td className="td whitespace-nowrap text-xs">
                          {formatDateTime(entry.returnedAt)}
                        </td>
                        <td className="td">{entry.outcome ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}
      </Modal>

    </>
  )
}

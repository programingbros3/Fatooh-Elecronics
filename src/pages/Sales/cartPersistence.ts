import type { Item } from '../../types/inventory'
import type { PaymentMethod, PriceType, WarrantyUnit } from '../../types/shared'

export const CART_DRAFT_VERSION = 2
export const MAX_CART_LINES = 200

const PRICE_TYPES: readonly PriceType[] = ['wholesale', 'retail']
const PAYMENT_METHODS: readonly PaymentMethod[] = ['cash', 'visa']
const WARRANTY_UNITS: readonly WarrantyUnit[] = ['day', 'week', 'month', 'year']

export interface CartLineDraft {
  itemId: number
  quantity: number
  priceType: PriceType
  hasWarranty: boolean
  warrantyDurationValue: string
  warrantyDurationUnit: WarrantyUnit
  displayedPriceSnapshot: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isPriceType(value: unknown): value is PriceType {
  return typeof value === 'string' && PRICE_TYPES.includes(value as PriceType)
}

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === 'string' && PAYMENT_METHODS.includes(value as PaymentMethod)
}

function isWarrantyUnit(value: unknown): value is WarrantyUnit {
  return typeof value === 'string' && WARRANTY_UNITS.includes(value as WarrantyUnit)
}

export function isCartLineDraft(value: unknown): value is CartLineDraft {
  if (!isRecord(value)) return false
  return (
    Number.isInteger(value.itemId) &&
    typeof value.itemId === 'number' &&
    value.itemId > 0 &&
    Number.isInteger(value.quantity) &&
    typeof value.quantity === 'number' &&
    value.quantity >= 0 &&
    isPriceType(value.priceType) &&
    typeof value.hasWarranty === 'boolean' &&
    typeof value.warrantyDurationValue === 'string' &&
    value.warrantyDurationValue.length <= 16 &&
    isWarrantyUnit(value.warrantyDurationUnit) &&
    typeof value.displayedPriceSnapshot === 'number' &&
    Number.isFinite(value.displayedPriceSnapshot) &&
    value.displayedPriceSnapshot >= 0
  )
}

export function isCartDraft(value: unknown): value is CartLineDraft[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_CART_LINES &&
    value.every(isCartLineDraft) &&
    new Set(value.map((line) => line.itemId)).size === value.length
  )
}

export function cartUnitPrice(item: Item, priceType: PriceType): number {
  return priceType === 'wholesale' ? item.wholesale_price : item.retail_price
}

export interface CartPriceChange {
  itemId: number
  oldPrice: number
  newPrice: number
}

export interface CartStockShortage {
  itemId: number
  requestedQuantity: number
  availableQuantity: number
}

export interface CartReferenceValidation {
  availableLines: CartLineDraft[]
  missingItemIds: number[]
  priceChanges: CartPriceChange[]
  stockShortages: CartStockShortage[]
}

export function inspectCartReferences(
  drafts: CartLineDraft[],
  currentItems: Item[]
): CartReferenceValidation {
  const itemsById = new Map(currentItems.map((item) => [item.id, item]))
  const availableLines: CartLineDraft[] = []
  const missingItemIds: number[] = []
  const priceChanges: CartPriceChange[] = []
  const stockShortages: CartStockShortage[] = []

  for (const line of drafts) {
    const item = itemsById.get(line.itemId)
    if (!item) {
      missingItemIds.push(line.itemId)
      continue
    }
    availableLines.push(line)
    const currentPrice = cartUnitPrice(item, line.priceType)
    if (Math.round(line.displayedPriceSnapshot * 100) !== Math.round(currentPrice * 100)) {
      priceChanges.push({
        itemId: line.itemId,
        oldPrice: line.displayedPriceSnapshot,
        newPrice: currentPrice
      })
    }
    if (line.quantity > item.quantity) {
      stockShortages.push({
        itemId: line.itemId,
        requestedQuantity: line.quantity,
        availableQuantity: item.quantity
      })
    }
  }

  return { availableLines, missingItemIds, priceChanges, stockShortages }
}

function migrateLegacyLine(value: unknown): CartLineDraft | null {
  if (!isRecord(value) || !isRecord(value.item)) return null
  const item = value.item
  if (
    !Number.isInteger(item.id) ||
    typeof item.id !== 'number' ||
    item.id <= 0 ||
    !isPriceType(value.priceType) ||
    !Number.isInteger(value.quantity) ||
    typeof value.quantity !== 'number' ||
    value.quantity < 0 ||
    typeof value.hasWarranty !== 'boolean' ||
    typeof value.warrantyDurationValue !== 'string' ||
    !isWarrantyUnit(value.warrantyDurationUnit)
  ) {
    return null
  }

  const snapshot = value.priceType === 'wholesale' ? item.wholesale_price : item.retail_price
  if (typeof snapshot !== 'number' || !Number.isFinite(snapshot) || snapshot < 0) return null

  return {
    itemId: item.id,
    quantity: value.quantity,
    priceType: value.priceType,
    hasWarranty: value.hasWarranty,
    warrantyDurationValue: value.warrantyDurationValue.slice(0, 16),
    warrantyDurationUnit: value.warrantyDurationUnit,
    displayedPriceSnapshot: snapshot
  }
}

export function migrateCartDraft(value: unknown, previousVersion: number): CartLineDraft[] | null {
  if (previousVersion !== 0 && previousVersion !== 1) return null
  if (isCartDraft(value)) return value
  if (!Array.isArray(value) || value.length > MAX_CART_LINES) return null

  const migrated = value.map(migrateLegacyLine)
  if (migrated.some((line) => line === null)) return null
  const lines = migrated.filter((line): line is CartLineDraft => line !== null)
  return new Set(lines.map((line) => line.itemId)).size === lines.length ? lines : null
}

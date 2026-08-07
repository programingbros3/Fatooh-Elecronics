import { describe, expect, it } from 'vitest'
import type { Item } from '../src/types/inventory'
import {
  inspectCartReferences,
  isCartDraft,
  migrateCartDraft,
  type CartLineDraft
} from '../src/pages/Sales/cartPersistence'

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: 1,
    barcode: null,
    name: 'شاحن',
    category_id: 1,
    purchase_price: 20,
    wholesale_price: 30,
    retail_price: 40,
    quantity: 5,
    min_quantity: 1,
    last_received_at: null,
    notes: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

const draft: CartLineDraft = {
  itemId: 1,
  quantity: 3,
  priceType: 'retail',
  hasWarranty: false,
  warrantyDurationValue: '1',
  warrantyDurationUnit: 'month',
  displayedPriceSnapshot: 40
}

describe('sales cart references', () => {
  it('migrates a legacy full-item line into a reference-only draft', () => {
    const migrated = migrateCartDraft(
      [
        {
          item: item(),
          quantity: 2,
          priceType: 'retail',
          hasWarranty: false,
          warrantyDurationValue: '1',
          warrantyDurationUnit: 'month'
        }
      ],
      1
    )
    expect(migrated).toEqual([{ ...draft, quantity: 2 }])
    expect(migrated?.[0]).not.toHaveProperty('item')
  })

  it('rejects malformed and duplicate drafts', () => {
    expect(isCartDraft([{ ...draft }, { ...draft }])).toBe(false)
    expect(isCartDraft([{ ...draft, displayedPriceSnapshot: Number.NaN }])).toBe(false)
  })

  it('detects deleted items, changed prices and reduced stock', () => {
    const validation = inspectCartReferences(
      [draft, { ...draft, itemId: 2, quantity: 1 }],
      [item({ retail_price: 45, quantity: 2 })]
    )
    expect(validation.availableLines).toEqual([draft])
    expect(validation.missingItemIds).toEqual([2])
    expect(validation.priceChanges).toEqual([{ itemId: 1, oldPrice: 40, newPrice: 45 }])
    expect(validation.stockShortages).toEqual([
      { itemId: 1, requestedQuantity: 3, availableQuantity: 2 }
    ])
  })
})

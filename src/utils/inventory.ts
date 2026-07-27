import type { Item, ItemStatus } from '../types/inventory'

export function getItemStatus(item: Item): ItemStatus {
  if (item.quantity === 0) return 'out'
  if (item.quantity <= item.min_quantity) return 'low'
  return 'available'
}

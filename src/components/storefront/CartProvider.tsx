'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export const CART_STORAGE_KEY = 'eggscellent_cart_v1';
export const MAX_CART_ITEMS = 20;
export const MAX_ITEM_QTY = 50;

export interface CartLineItem {
  variant_id: string;
  quantity: number;
}

export type CartError = 'CART_ITEM_LIMIT' | 'MAX_QTY_REACHED';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCartFromStorage(raw: string | null): CartLineItem[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const merged = new Map<string, number>();
  for (const entry of data) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { variant_id: id, quantity: qty } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || !UUID_RE.test(id)) continue;
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > MAX_ITEM_QTY) continue;
    const key = id.toLowerCase();
    if (!merged.has(key) && merged.size >= MAX_CART_ITEMS) continue;
    merged.set(key, Math.min(MAX_ITEM_QTY, (merged.get(key) ?? 0) + qty));
  }
  return Array.from(merged, ([variant_id, quantity]) => ({ variant_id, quantity }));
}

export function serializeCartForStorage(items: CartLineItem[]): string {
  return JSON.stringify(items.map(({ variant_id, quantity }) => ({ variant_id, quantity })));
}

export function addCartItem(
  items: CartLineItem[],
  variantId: string,
  delta = 1,
  maxQty?: number,
): { items: CartLineItem[]; error?: CartError } {
  const cap = Math.min(MAX_ITEM_QTY, maxQty ?? MAX_ITEM_QTY);
  const existing = items.find((i) => i.variant_id === variantId);
  if (!existing && items.length >= MAX_CART_ITEMS) return { items, error: 'CART_ITEM_LIMIT' };
  const current = existing?.quantity ?? 0;
  const target = current + delta;
  const next = Math.min(cap, target);
  if (next <= current) return { items, error: delta > 0 ? 'MAX_QTY_REACHED' : undefined };
  const updated = existing
    ? items.map((i) => (i.variant_id === variantId ? { ...i, quantity: next } : i))
    : [...items, { variant_id: variantId, quantity: next }];
  return next < target ? { items: updated, error: 'MAX_QTY_REACHED' } : { items: updated };
}

export function setCartItemQuantity(
  items: CartLineItem[],
  variantId: string,
  quantity: number,
  maxQty?: number,
): CartLineItem[] {
  if (quantity <= 0) return removeCartItem(items, variantId);
  const next = Math.min(Math.floor(quantity), MAX_ITEM_QTY, maxQty ?? MAX_ITEM_QTY);
  if (next <= 0) return removeCartItem(items, variantId);
  if (items.some((i) => i.variant_id === variantId)) {
    return items.map((i) => (i.variant_id === variantId ? { ...i, quantity: next } : i));
  }
  if (items.length >= MAX_CART_ITEMS) return items;
  return [...items, { variant_id: variantId, quantity: next }];
}

export function removeCartItem(items: CartLineItem[], variantId: string): CartLineItem[] {
  return items.filter((i) => i.variant_id !== variantId);
}

export function getCartTotalQuantity(items: CartLineItem[]): number {
  return items.reduce((sum, i) => sum + i.quantity, 0);
}

export interface CartContextValue {
  items: CartLineItem[];
  hydrated: boolean;
  totalQuantity: number;
  addItem: (variantId: string, delta?: number, maxQty?: number) => CartError | undefined;
  setQuantity: (variantId: string, quantity: number, maxQty?: number) => void;
  removeItem: (variantId: string) => void;
  clearCart: () => void;
  getItemQuantity: (variantId: string) => number;
}

const DEFAULT_CART: CartContextValue = {
  items: [],
  hydrated: false,
  totalQuantity: 0,
  addItem: () => undefined,
  setQuantity: () => undefined,
  removeItem: () => undefined,
  clearCart: () => undefined,
  getItemQuantity: () => 0,
};

const CartContext = createContext<CartContextValue>(DEFAULT_CART);

export function useCart(): CartContextValue {
  return useContext(CartContext);
}

function readStorage(): string | null {
  try {
    return window.localStorage.getItem(CART_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartLineItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const itemsRef = useRef<CartLineItem[]>([]);

  const commit = useCallback((next: CartLineItem[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);

  useEffect(() => {
    commit(parseCartFromStorage(readStorage()));
    setHydrated(true);
    const onStorage = (e: StorageEvent) => {
      if (e.key === CART_STORAGE_KEY || e.key === null) commit(parseCartFromStorage(readStorage()));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [commit]);

  useEffect(() => {
    if (!hydrated) return;
    const serialized = serializeCartForStorage(items);
    try {
      if (window.localStorage.getItem(CART_STORAGE_KEY) !== serialized) {
        window.localStorage.setItem(CART_STORAGE_KEY, serialized);
      }
    } catch (error) {
      console.warn('Cart persistence failed', error instanceof Error ? error.name : 'unknown');
    }
  }, [items, hydrated]);

  const addItem = useCallback(
    (variantId: string, delta = 1, maxQty?: number) => {
      const result = addCartItem(itemsRef.current, variantId, delta, maxQty);
      if (result.items !== itemsRef.current) commit(result.items);
      return result.error;
    },
    [commit],
  );
  const setQuantity = useCallback(
    (variantId: string, quantity: number, maxQty?: number) =>
      commit(setCartItemQuantity(itemsRef.current, variantId, quantity, maxQty)),
    [commit],
  );
  const removeItem = useCallback(
    (variantId: string) => commit(removeCartItem(itemsRef.current, variantId)),
    [commit],
  );
  const clearCart = useCallback(() => commit([]), [commit]);

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      hydrated,
      totalQuantity: getCartTotalQuantity(items),
      addItem,
      setQuantity,
      removeItem,
      clearCart,
      getItemQuantity: (variantId) => items.find((i) => i.variant_id === variantId)?.quantity ?? 0,
    }),
    [items, hydrated, addItem, setQuantity, removeItem, clearCart],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const SHORTCUT_IDS = ["my-route", "load-check", "deliveries", "pallet-check", "pallet-lookup", "batch-lookup", "delivery-drafts", "day-summary", "pickup-points", "history", "my-incidents"] as const;
export type ShortcutId = (typeof SHORTCUT_IDS)[number];
export const readShortcutIds = (value: unknown): ShortcutId[] => Array.isArray(value)
    ? [...new Set(value.filter((id): id is ShortcutId => typeof id === "string" && SHORTCUT_IDS.some((allowed) => allowed === id)))].slice(0, 4) : [];
export const toggleShortcut = (current: ShortcutId[], id: ShortcutId): ShortcutId[] => {
    if (current.includes(id)) { return current.filter((entry) => entry !== id); }
    if (current.length >= 4) { throw new Error("Możesz wybrać do czterech skrótów. Najpierw usuń jeden z obecnych."); }
    return [...current, id];
};

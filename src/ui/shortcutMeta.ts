import type {ShortcutId} from "../terminal/shortcuts";
import type {IconName} from "./Icon";

export const SHORTCUT_META: Record<ShortcutId, {label: string; icon: IconName}> = {
    "my-route": {label: "Moja trasa", icon: "navigate"}, "load-check": {label: "Załadunek", icon: "truck"},
    deliveries: {label: "Dostawy", icon: "list"}, "pallet-check": {label: "Kontrola palety", icon: "scan"},
    "pallet-lookup": {label: "Sprawdź paletę", icon: "pallet"}, "batch-lookup": {label: "Statusy paczek", icon: "scanLine"},
    "delivery-drafts": {label: "Notatki", icon: "message"}, "day-summary": {label: "Podsumowanie", icon: "check"},
    "pickup-points": {label: "Punkty odbioru", icon: "mapPin"}, history: {label: "Historia", icon: "history"},
    "my-incidents": {label: "Moje sprawy", icon: "alert"},
};

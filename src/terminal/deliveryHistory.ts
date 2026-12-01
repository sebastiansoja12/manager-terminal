import type {Delivery} from "./deliveries";

export type DeliveryHistoryEntry = {
    eventType: string; occurredAt: string; userId: string | null;
    deliveryStatus: string | null; lifecycleStatus: string;
    originDepartmentId: string | null; destinationDepartmentId: string | null;
    pickupMethod: string | null; method: string | null;
    pickupPointId: string | null; deliveryPickupPointId: string | null;
    supplierId: string | null; vehicleId: string | null;
    signatureRequired: boolean | null; instructions: string | null; plannedAt: string | null; stepCount: number;
};
export type DeliveryRelation = {relation: string; delivery: Delivery};
export const DELIVERY_EVENT_LABELS: Record<string, string> = {
    CREATED: "Utworzono dostawę", MODIFIED: "Zmieniono dostawę", ATTEMPT_RECORDED: "Zarejestrowano próbę",
    COMPLETED: "Zakończono dostawę", CANCELED: "Anulowano dostawę",
};
export const DELIVERY_RELATION_LABELS: Record<string, string> = {
    SOURCE: "Dostawa źródłowa", DERIVED: "Dostawa przesyłki pochodnej", REPLACED_BY: "Zastąpiona przez",
    REPLACES: "Zastępuje dostawę", CONTINUES: "Kontynuuje dostawę", CONTINUED_BY: "Kontynuowana przez",
};
export const DELIVERY_HISTORY_FIELDS = {
    deliveryStatus: "Status doręczenia", lifecycleStatus: "Stan dostawy", method: "Sposób doręczenia",
    plannedAt: "Planowany termin", supplierId: "Kurier — ID", vehicleId: "Pojazd — ID",
    destinationDepartmentId: "Oddział docelowy — ID", deliveryPickupPointId: "Docelowy punkt — ID",
    signatureRequired: "Wymagany podpis", instructions: "Instrukcje", stepCount: "Liczba kroków",
} as const;
export type DeliveryHistoryField = keyof typeof DELIVERY_HISTORY_FIELDS;

export const deliveryHistoryTimeline = (entries: DeliveryHistoryEntry[]) => {
    const chronological = [...entries].sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt));
    return chronological.map((entry, index) => {
        const previous = chronological[index - 1];
        const changes = (Object.keys(DELIVERY_HISTORY_FIELDS) as DeliveryHistoryField[])
            .filter((field) => previous ? previous[field] !== entry[field] : entry[field] !== null)
            .map((field) => ({field, before: previous ? previous[field] : null, after: entry[field]}));
        return {entry, changes, initial: !previous};
    }).reverse();
};

export const uniqueDeliveryRelations = (relations: DeliveryRelation[], currentId: string) => {
    const seen = new Set<string>();
    return relations.filter((relation) => {
        const key = JSON.stringify([relation.relation, relation.delivery.id]);
        if (relation.delivery.id === currentId || seen.has(key)) { return false; }
        seen.add(key);
        return true;
    });
};

import {router, useFocusEffect} from "expo-router";
import React, {useCallback, useMemo, useState} from "react";
import {Text, View} from "react-native";
import {useTerminal} from "../state/TerminalContext";
import {readJson} from "../state/storage";
import {addressNoteKey, noteAddressFromParam, readAddressNote, readNoteAddress} from "../terminal/addressNotes";
import type {AddressNote} from "../terminal/addressNotes";
import type {RouteAddress} from "../terminal/route";
import {Banner, Button, SectionLabel} from "./components";
import {colors, spacing} from "./theme";

export function AddressNoteLink({address, disabled}: {address: RouteAddress | null; disabled?: boolean}) {
    const {serverUrl, user} = useTerminal();
    const addressJson = JSON.stringify(readNoteAddress(address));
    const target = useMemo(() => noteAddressFromParam(addressJson), [addressJson]);
    if (!user || !target) { return null; }
    const noteKey = addressNoteKey(serverUrl, user.userId.value, target);
    return <AddressNotePreview key={noteKey} noteKey={noteKey} address={target} disabled={disabled}/>;
}
function AddressNotePreview({noteKey, address, disabled}: {noteKey: string; address: RouteAddress; disabled?: boolean}) {
    const [note, setNote] = useState<AddressNote | null>(null);
    const [error, setError] = useState<string | null>(null);
    useFocusEffect(useCallback(() => {
        let active = true;
        readJson<unknown>(noteKey, null, true).then((stored) => {
            const record = readAddressNote(stored, address);
            if (active) { setNote(record); setError(null); }
        }).catch(() => { if (active) { setNote(null); setError("Nie odczytano zapisanych wskazówek. Otwórz adres, aby ponowić odczyt."); } });
        return () => { active = false; };
    }, [noteKey, address]));
    return <View style={{gap: spacing.sm}}>
        {note ? <><SectionLabel>Twoje wskazówki do adresu</SectionLabel><Text selectable numberOfLines={3} style={{color: colors.textSecondary, fontSize: 14, lineHeight: 21}}>{note.text}</Text></> : null}
        {error ? <Banner tone="warning" title="Sprawdź wskazówki do adresu" description={error}/> : null}
        <Button label={note ? "Edytuj wskazówki do adresu" : "Wskazówki do tego adresu"} icon="message" variant="ghost" disabled={disabled}
            onPress={() => router.push({pathname: "/address-note", params: {address: JSON.stringify(address)}})}/>
    </View>;
}

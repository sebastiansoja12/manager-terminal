import React, {useState} from "react";
import {Platform, Share, View} from "react-native";
import {Banner, Button} from "./components";
import {spacing} from "./theme";

export function ReportButton({title, message, filename, disabled}: {title: string; message: string; filename: string; disabled?: boolean}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const share = async () => {
        setBusy(true); setError(null);
        try {
            if (Platform.OS === "web") {
                const url = URL.createObjectURL(new Blob(["\ufeff", message], {type: "text/plain;charset=utf-8"}));
                const link = document.createElement("a");
                try {
                    link.href = url; link.download = filename; document.body.appendChild(link); link.click();
                } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
            } else {
                await Share.share({title, message}, {dialogTitle: title, subject: title});
            }
        } catch (exception) { setError((exception as Error).message); }
        finally { setBusy(false); }
    };
    return <View style={{gap: spacing.sm}}>
        <Button label={Platform.OS === "web" ? "Pobierz raport" : "Udostępnij raport"} icon="list" variant="secondary" disabled={disabled} loading={busy} onPress={() => { void share(); }}/>
        {error ? <Banner tone="warning" title="Nie otwarto raportu" description={error}/> : null}
    </View>;
}

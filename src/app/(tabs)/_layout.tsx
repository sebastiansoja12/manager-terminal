import {Tabs} from "expo-router";
import React from "react";
import {useTerminal} from "../../state/TerminalContext";
import {colors} from "../../ui/theme";
import {BottomNav} from "../../ui/components";

export default function WorkspaceLayout() {
    const {outbox} = useTerminal();
    return <Tabs screenOptions={{headerShown: false, sceneStyle: {backgroundColor: colors.background}}} tabBar={({state, emitter, navigateToTab}) => <BottomNav activeRoute={state.routes[state.index].name} badges={{"/more": outbox.length}} onSelect={(name) => {
        const route = state.routes.find((entry) => entry.name === name);
        if (!route) { return; }
        const event = emitter.emit({type: "tabPress", target: route.key, canPreventDefault: true});
        if (route.key !== state.routes[state.index].key && !event.defaultPrevented) { navigateToTab(route.key); }
    }}/>}>
        <Tabs.Screen name="home" options={{title: "Dzisiaj"}}/>
        <Tabs.Screen name="my-route" options={{title: "Trasa"}}/>
        <Tabs.Screen name="scan-menu" options={{title: "Skanuj"}}/>
        <Tabs.Screen name="my-incidents" options={{title: "Sprawy"}}/>
        <Tabs.Screen name="more" options={{title: "Więcej"}}/>
    </Tabs>;
}

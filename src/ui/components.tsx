import React, {useState} from "react";
import {ActivityIndicator, Pressable, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle} from "react-native";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {Icon, IconName} from "./Icon";
import {colors, radius, shadows, spacing, typography} from "./theme";

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

type ButtonProps = {
    label: string;
    onPress: () => void;
    variant?: ButtonVariant;
    icon?: IconName;
    disabled?: boolean;
    loading?: boolean;
    large?: boolean;
    style?: ViewStyle;
};

const buttonTextColor: Record<ButtonVariant, string> = {
    primary: colors.primaryText,
    secondary: colors.text,
    danger: colors.dangerText,
    ghost: colors.primary,
};

export function Button({label, onPress, variant = "primary", icon, disabled, loading, large, style}: ButtonProps) {
    const inactive = disabled || loading;
    const textColor = buttonTextColor[variant];
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityState={{disabled: Boolean(inactive), busy: Boolean(loading)}}
            aria-disabled={Boolean(inactive)}
            aria-busy={Boolean(loading)}
            disabled={inactive}
            onPress={onPress}
            style={({pressed}) => [
                styles.button,
                styles[variant],
                large && styles.large,
                inactive && styles.disabled,
                pressed && !inactive && styles.pressed,
                style,
            ]}
        >
            {loading
                ? <ActivityIndicator color={textColor}/>
                : (
                    <>
                        {icon ? <Icon name={icon} size={large ? 22 : 18} color={textColor} strokeWidth={2.4}/> : null}
                        <Text style={[styles.buttonText, {color: textColor}, large && styles.largeText]}>{label}</Text>
                    </>
                )}
        </Pressable>
    );
}

type IconButtonProps = {
    icon: IconName;
    label: string;
    onPress: () => void;
    tone?: "neutral" | "primary" | "success" | "info" | "danger";
    size?: number;
    disabled?: boolean;
    style?: ViewStyle;
};

const iconButtonTones = {
    neutral: {background: colors.surface, border: colors.border, color: colors.text},
    primary: {background: colors.primary, border: colors.primary, color: colors.primaryText},
    success: {background: colors.successSurface, border: colors.successSurface, color: colors.successText},
    info: {background: colors.infoSurface, border: colors.infoSurface, color: colors.infoText},
    danger: {background: colors.dangerSurface, border: "transparent", color: colors.dangerText},
};

export function IconButton({icon, label, onPress, tone = "neutral", size = 44, disabled, style}: IconButtonProps) {
    const palette = iconButtonTones[tone];
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={disabled}
            onPress={onPress}
            hitSlop={6}
            style={({pressed}) => [
                styles.iconButton,
                {width: size, height: size, backgroundColor: palette.background, borderColor: palette.border},
                disabled && styles.disabled,
                pressed && styles.pressed,
                style,
            ]}
        >
            <Icon name={icon} size={Math.round(size * 0.45)} color={palette.color}/>
        </Pressable>
    );
}

type FieldProps = TextInputProps & {
    label: string;
    icon?: IconName;
    hideLabel?: boolean;
    inputRef?: React.Ref<React.ComponentRef<typeof TextInput>>;
};

export function Field({label, icon, hideLabel, inputRef, style, onFocus, onBlur, ...props}: FieldProps) {
    const [focused, setFocused] = useState(false);
    return (
        <View style={styles.field}>
            {hideLabel ? null : <Text style={styles.label}>{label}</Text>}
            <View style={[styles.inputBox, focused && styles.inputFocused, props.editable === false && styles.inputDisabled]}>
                {icon ? <Icon name={icon} size={18} color={focused ? colors.primary : colors.textMuted}/> : null}
                <TextInput
                    ref={inputRef}
                    accessibilityLabel={label}
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, style]}
                    {...props}
                    onFocus={(event) => { setFocused(true); onFocus?.(event); }}
                    onBlur={(event) => { setFocused(false); onBlur?.(event); }}
                />
            </View>
        </View>
    );
}

export type BannerTone = "success" | "warning" | "danger" | "info";

const bannerPalette: Record<BannerTone, {background: string; border: string; icon: IconName; iconColor: string}> = {
    success: {background: colors.successSurface, border: colors.success, icon: "check", iconColor: colors.successText},
    warning: {background: colors.warningSurface, border: colors.warning, icon: "alert", iconColor: colors.warning},
    danger: {background: colors.dangerSurface, border: colors.danger, icon: "alert", iconColor: colors.dangerText},
    info: {background: colors.infoSurface, border: colors.info, icon: "info", iconColor: colors.infoText},
};

type BannerProps = {
    tone: BannerTone;
    title: string;
    description?: string | null;
    icon?: IconName;
    action?: {label: string; onPress: () => void} | null;
};

export function Banner({tone, title, description, icon, action}: BannerProps) {
    const palette = bannerPalette[tone];
    return (
        <View accessibilityRole="alert" style={[styles.banner, {backgroundColor: palette.background, borderColor: palette.border}]}>
            <View style={styles.bannerHeading}>
                <Icon name={icon || palette.icon} size={20} color={palette.iconColor} strokeWidth={2.4}/>
                <View style={styles.bannerText}>
                <Text style={styles.bannerTitle}>{title}</Text>
                {description ? <Text style={styles.bannerDescription}>{description}</Text> : null}
                </View>
            </View>
            {action ? (
                <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={8}
                           style={({pressed}) => [styles.bannerAction, pressed && styles.pressed]}>
                    <Text style={[styles.bannerActionText, {color: palette.iconColor}]}>{action.label}</Text>
                    <Icon name="chevronRight" size={16} color={palette.iconColor}/>
                </Pressable>
            ) : null}
        </View>
    );
}

type TileProps = {
    icon: IconName;
    iconColor?: string;
    title: string;
    subtitle?: string | null;
    badge?: string | null;
    onPress: () => void;
    style?: ViewStyle;
};

export function Tile({icon, iconColor = colors.text, title, subtitle, badge, onPress, style}: TileProps) {
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={badge ? `${title}, ${badge}` : title}
            onPress={onPress}
            style={({pressed}) => [styles.tile, pressed && styles.pressed, style]}
        >
            <View style={styles.tileIcon}>
                <Icon name={icon} size={22} color={iconColor}/>
            </View>
            <View style={styles.tileText}>
                <Text style={styles.tileTitle}>{title}</Text>
                {subtitle ? <Text style={styles.tileSubtitle}>{subtitle}</Text> : null}
            </View>
            {badge ? <Badge value={badge}/> : null}
            <Icon name="chevronRight" size={20} color={colors.textMuted}/>
        </Pressable>
    );
}

export function Badge({value, style}: {value: string; style?: ViewStyle}) {
    return (
        <View style={[styles.badge, style]}>
            <Text style={styles.badgeText}>{value}</Text>
        </View>
    );
}

type ChipProps = {
    label: string;
    disabled?: boolean;
    selected?: boolean;
    onPress?: () => void;
    icon?: IconName;
    iconColor?: string;
};

export function Chip({label, selected, onPress, icon, iconColor, disabled = false}: ChipProps) {
    const content = (
        <>
            {icon ? <Icon name={icon} size={15} color={selected ? colors.primaryText : iconColor || colors.textSecondary} strokeWidth={2.4}/> : null}
            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
        </>
    );
    if (!onPress) {
        return <View style={[styles.chip, selected && styles.chipSelected]}>{content}</View>;
    }
    return (
        <Pressable
            accessibilityRole={selected === undefined ? "button" : "tab"}
            accessibilityState={{disabled, ...(selected === undefined ? {} : {selected})}}
            disabled={disabled}
            aria-disabled={disabled}
            aria-selected={selected}
            onPress={onPress}
            style={({pressed}) => [styles.chip, selected && styles.chipSelected, disabled && {opacity: 0.5}, pressed && styles.pressed]}
        >
            {content}
        </Pressable>
    );
}

export type PillTone = "success" | "warning" | "danger" | "info" | "neutral";

const pillPalette: Record<PillTone, {background: string; color: string}> = {
    success: {background: colors.successSurface, color: colors.successText},
    warning: {background: colors.warningSurface, color: colors.warning},
    danger: {background: colors.dangerSurface, color: colors.dangerText},
    info: {background: colors.infoSurface, color: colors.infoText},
    neutral: {background: colors.surfaceRaised, color: colors.textSecondary},
};

export function Pill({label, tone = "neutral", dot}: {label: string; tone?: PillTone; dot?: boolean}) {
    const palette = pillPalette[tone];
    return (
        <View style={[styles.pill, {backgroundColor: palette.background}]}>
            {dot ? <View style={[styles.pillDot, {backgroundColor: palette.color}]}/> : null}
            <Text style={[styles.pillText, {color: palette.color}]}>{label}</Text>
        </View>
    );
}

export function SectionLabel({children, right}: {children: string; right?: React.ReactNode}) {
    return (
        <View style={styles.sectionLabelRow}>
            <Text style={typography.overline}>{children}</Text>
            {right}
        </View>
    );
}

export function Card({children, style}: {children: React.ReactNode; style?: ViewStyle | ViewStyle[]}) {
    return <View style={[styles.card, style]}>{children}</View>;
}

const NAV_ITEMS: {href: "/home" | "/my-route" | "/scan-menu" | "/my-incidents" | "/more"; label: string; icon: IconName}[] = [
    {href: "/home", label: "Dzisiaj", icon: "home"},
    {href: "/my-route", label: "Trasa", icon: "navigate"},
    {href: "/scan-menu", label: "Skanuj", icon: "scan"},
    {href: "/my-incidents", label: "Sprawy", icon: "message"},
    {href: "/more", label: "Więcej", icon: "grid"},
];

export function BottomNav({badges, activeRoute, onSelect}: {badges?: Partial<Record<string, number>>; activeRoute: string; onSelect: (route: string) => void}) {
    const insets = useSafeAreaInsets();
    return (
        <View style={[styles.nav, {paddingBottom: Math.max(insets.bottom, spacing.sm)}]} accessibilityRole="tablist">
            {NAV_ITEMS.map((item) => {
                const active = activeRoute === item.href.slice(1);
                const count = badges?.[item.href] || 0;
                return (
                    <Pressable
                        key={item.href}
                        accessibilityRole="tab"
                        accessibilityLabel={count ? `${item.label}, ${count}` : item.label}
                        accessibilityState={{selected: active}}
                        aria-selected={active}
                        onPress={() => onSelect(item.href.slice(1))}
                        style={({pressed}) => [styles.navItem, active && styles.navItemActive, pressed && styles.pressed]}
                    >
                        <View style={[styles.navIcon, active && styles.navIconActive, item.href === "/scan-menu" && styles.navScan]}>
                            <Icon name={item.icon} size={22} color={item.href === "/scan-menu" ? colors.accentText : active ? colors.primary : colors.textMuted}/>
                            {count ? <Badge value={String(count)} style={styles.navBadge}/> : null}
                        </View>
                        <Text style={[styles.navLabel, active && styles.navLabelActive]}>{item.label}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

export function ScreenHeading({eyebrow, title, subtitle, action}: {eyebrow?: string; title: string; subtitle?: string; action?: React.ReactNode}) {
    const insets = useSafeAreaInsets();
    return <View style={[styles.screenHeading, {paddingTop: insets.top + spacing.sm}]}>
        <View style={styles.screenHeadingText}>
            {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
            <Text accessibilityRole="header" style={styles.screenTitle}>{title}</Text>
            {subtitle ? <Text style={styles.screenSubtitle}>{subtitle}</Text> : null}
        </View>
        {action}
    </View>;
}

export function Disclosure({title, hint, children, defaultOpen = false}: {title: string; hint?: string; children: React.ReactNode; defaultOpen?: boolean}) {
    const [openOverride, setOpenOverride] = useState<boolean | null>(null);
    const open = openOverride ?? defaultOpen;
    return <View style={styles.disclosure}>
        <Pressable accessibilityRole="button" accessibilityState={{expanded: open}} aria-expanded={open} onPress={() => setOpenOverride(!open)} style={styles.disclosureToggle}>
            <View style={styles.screenHeadingText}>
                <Text style={styles.disclosureTitle}>{title}</Text>
                {hint ? <Text style={styles.disclosureHint}>{hint}</Text> : null}
            </View>
            <Icon name={open ? "chevronUp" : "chevronDown"} size={18} color={colors.textMuted}/>
        </Pressable>
        {open ? <View style={styles.disclosureContent}>{children}</View> : null}
    </View>;
}

export function SegmentedControl<T extends string>({value, options, onChange}: {value: T; options: readonly {value: T; label: string}[]; onChange: (value: T) => void}) {
    return <View style={styles.segments} accessibilityRole="tablist">{options.map((option) => <Pressable key={option.value} accessibilityRole="tab"
        accessibilityState={{selected: option.value === value}} aria-selected={option.value === value} onPress={() => onChange(option.value)}
        style={[styles.segment, option.value === value && styles.segmentActive]}>
        <Text style={[styles.segmentText, option.value === value && styles.segmentTextActive]}>{option.label}</Text>
    </Pressable>)}</View>;
}

const styles = StyleSheet.create({
    button: {
        minHeight: 52,
        paddingVertical: spacing.md,
        borderRadius: radius.md,
        paddingHorizontal: spacing.lg,
        flexDirection: "row",
        gap: spacing.sm,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: "transparent",
    },
    primary: {backgroundColor: colors.primary},
    secondary: {backgroundColor: colors.surface, borderColor: colors.border},
    danger: {backgroundColor: colors.dangerSurface, borderColor: colors.danger},
    ghost: {backgroundColor: "transparent"},
    large: {minHeight: 58, borderRadius: radius.lg},
    disabled: {opacity: 0.45},
    pressed: {opacity: 0.82, transform: [{scale: 0.985}]},
    buttonText: {fontSize: 15, lineHeight: 21, fontWeight: "700", textAlign: "center", flexShrink: 1},
    largeText: {fontSize: 17, fontWeight: "700"},
    iconButton: {borderRadius: radius.md, borderWidth: 1, alignItems: "center", justifyContent: "center"},
    field: {gap: spacing.sm},
    label: {color: colors.textSecondary, fontSize: 13, fontWeight: "600"},
    inputBox: {
        minHeight: 50,
        flexDirection: "row",
        alignItems: "center",
        gap: spacing.sm,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        paddingHorizontal: spacing.md,
    },
    inputFocused: {borderColor: colors.primary, boxShadow: "0 0 0 3px rgba(32, 56, 42, 0.12)"},
    inputDisabled: {backgroundColor: colors.surfaceRaised},
    input: {outlineStyle: "solid", outlineWidth: 0, flex: 1, minWidth: 0, minHeight: 50, color: colors.text, fontSize: 16},
    banner: {gap: spacing.xs, borderRadius: radius.lg, borderLeftWidth: 3, padding: spacing.lg},
    bannerHeading: {flexDirection: "row", alignItems: "flex-start", gap: spacing.md},
    bannerText: {flex: 1, gap: 4},
    bannerTitle: {color: colors.text, fontSize: 15, fontWeight: "700"},
    bannerDescription: {color: colors.textSecondary, fontSize: 13, lineHeight: 20},
    bannerAction: {flexDirection: "row", alignItems: "center", gap: spacing.xs, alignSelf: "flex-start", minHeight: 44, paddingHorizontal: spacing.md, marginLeft: spacing.lg, borderRadius: radius.sm},
    bannerActionText: {fontSize: 13, fontWeight: "700", flexShrink: 1},
    tile: {
        minHeight: 84,
        flexDirection: "row",
        alignItems: "center",
        gap: spacing.md,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.md,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
    },
    tileIcon: {
        width: 44,
        height: 44,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.surfaceRaised,
    },
    tileText: {flex: 1, gap: 4},
    tileTitle: {color: colors.text, fontSize: 16, fontWeight: "700"},
    tileSubtitle: {color: colors.textMuted, fontSize: 13, lineHeight: 19},
    badge: {
        minWidth: 22,
        height: 22,
        paddingHorizontal: 6,
        borderRadius: 11,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.primary,
    },
    badgeText: {color: colors.primaryText, fontSize: 12, fontWeight: "800"},
    chip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 44,
        paddingVertical: spacing.sm,
        paddingHorizontal: 14,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
    },
    chipSelected: {backgroundColor: colors.primary, borderColor: colors.primary},
    chipText: {color: colors.textSecondary, fontSize: 13, fontWeight: "600", flexShrink: 1},
    chipTextSelected: {color: colors.primaryText, fontWeight: "800"},
    pill: {flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, alignSelf: "flex-start"},
    pillDot: {width: 7, height: 7, borderRadius: 4},
    pillText: {fontSize: 12, fontWeight: "600", flexShrink: 1},
    sectionLabelRow: {flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, marginTop: spacing.xs},
    card: {
        boxShadow: shadows.card,
        backgroundColor: colors.surface,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: colors.border,
        padding: spacing.lg,
        gap: spacing.md,
    },
    screenHeading: {flexDirection: "row", alignItems: "center", gap: spacing.md, marginBottom: spacing.sm},
    screenHeadingText: {flex: 1, gap: 5},
    eyebrow: {color: colors.textMuted, fontSize: 11, fontWeight: "700", letterSpacing: 1.5, textTransform: "uppercase"},
    screenTitle: {color: colors.text, fontSize: 30, lineHeight: 36, fontWeight: "700", letterSpacing: -1},
    screenSubtitle: {color: colors.textMuted, fontSize: 14, lineHeight: 20},
    disclosure: {borderBottomWidth: 1, borderBottomColor: colors.border},
    disclosureToggle: {minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm},
    disclosureTitle: {color: colors.textSecondary, fontSize: 14, fontWeight: "600"},
    disclosureHint: {color: colors.textMuted, fontSize: 12, lineHeight: 18},
    disclosureContent: {gap: spacing.md, paddingBottom: spacing.lg},
    segments: {flexDirection: "row", padding: 4, borderRadius: radius.md, backgroundColor: colors.surfaceRaised},
    segment: {flex: 1, minHeight: 42, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderRadius: radius.sm},
    segmentActive: {backgroundColor: colors.surface, boxShadow: shadows.card},
    segmentText: {color: colors.textMuted, fontSize: 13, fontWeight: "600", textAlign: "center", flexShrink: 1},
    segmentTextActive: {color: colors.text, fontWeight: "700"},
    nav: {paddingHorizontal: spacing.sm, paddingTop: 6, flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface},
    navItem: {flex: 1, minHeight: 64, alignItems: "center", justifyContent: "center", gap: 2},
    navItemActive: {},
    navIcon: {height: 34, minWidth: 48, borderRadius: radius.md, alignItems: "center", justifyContent: "center"},
    navIconActive: {backgroundColor: colors.surfaceHighlight},
    navScan: {backgroundColor: colors.accent},
    navLabel: {color: colors.textMuted, fontSize: 10, fontWeight: "600"},
    navLabelActive: {color: colors.primary, fontWeight: "800"},
    navBadge: {position: "absolute", top: -6, right: -12, minWidth: 18, height: 18, paddingHorizontal: 4},
});

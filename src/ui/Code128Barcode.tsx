import React from "react";
import Svg, {Rect} from "react-native-svg";
import {code128Bars} from "../terminal/code128";

export function Code128Barcode({value, height}: {value: string; height: number}) {
    const widths = code128Bars(value);
    const total = widths.reduce((sum, width) => sum + width, 0);
    let position = 0;
    const bars: React.ReactElement[] = [];
    widths.forEach((width, index) => {
        if (index % 2 === 0) {
            bars.push(<Rect key={index} x={position} y={0} width={width} height={height} fill="#000000"/>);
        }
        position += width;
    });
    return (
        <Svg width="100%" height={height} viewBox={`0 0 ${total} ${height}`} preserveAspectRatio="none" accessibilityLabel={`Kod kreskowy ${value}`}>
            <Rect x={0} y={0} width={total} height={height} fill="#FFFFFF"/>
            {bars}
        </Svg>
    );
}

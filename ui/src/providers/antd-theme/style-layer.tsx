"use client";

import { StyleProvider } from "@ant-design/cssinjs";

/** Puts every Ant Design style in the `antd` cascade layer; the order is set in style.globals.css. */
export default function AntdStyleLayer({ children }: { children: React.ReactNode }) {
    return <StyleProvider layer>{children}</StyleProvider>;
}

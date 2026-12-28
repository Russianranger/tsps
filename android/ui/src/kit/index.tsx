// The interface kit: what screens are made of. kit.css holds the looks; nothing here knows about worlds or bots.

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { icons, type IconName } from "../pixel/icons";
import { Sprite } from "../pixel/Sprite";

const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

interface ButtonProps {
    /** `forward` is the green one: at most one on a screen, for what the person most likely came to do. */
    kind?: "forward" | "danger";
    onPress: () => void;
    disabled?: boolean;
    /** Names the button for tests. */
    action?: string;
    children: ReactNode;
}

export function Button({ kind, onPress, disabled, action, children }: ButtonProps) {
    return (
        <button type="button" className={classes("button cut focusable", kind)} onClick={onPress} disabled={disabled} data-action={action}>
            {children}
        </button>
    );
}

/** A slab of stone with content on it; `sunk` is one cut into the wall instead, for lists and logs. */
export function Panel({ sunk, className, children }: { sunk?: boolean; className?: string; children: ReactNode }) {
    return <div className={classes("cut", sunk && "sunk", className)}>{children}</div>;
}

export function Icon({ name, scale = 0.67 }: { name: IconName; scale?: number }) {
    return <Sprite picture={icons[name]} scale={scale} />;
}

/** A button of a controller, as it looks on one. */
export function KeyCap({ children }: { children: ReactNode }) {
    return <span className="keycap cut" aria-hidden>{children}</span>;
}

interface ChoiceProps<T> {
    name: string;
    hint?: ReactNode;
    value: T;
    options: { value: T; label: string }[];
    /** Also when it is the one it was. */
    onChange: (value: T) => void;
    disabled?: boolean;
}

/** One of a few, all in sight. */
export function Choice<T extends string | number>({ name, hint, value, options, onChange, disabled }: ChoiceProps<T>) {
    const id = useId();
    return (
        <div className="field">
            <span className="name" id={id}>{name}</span>
            <div className="choice" role="radiogroup" aria-labelledby={id}>
                {options.map((option) => (
                    <button
                        key={option.value} type="button" role="radio" aria-checked={option.value === value} disabled={disabled}
                        className="cut focusable" data-value={option.value} onClick={() => onChange(option.value)}
                    >
                        {option.label}
                    </button>
                ))}
            </div>
            {hint && <span className="hint">{hint}</span>}
        </div>
    );
}

interface StepperProps {
    name: string;
    hint?: string;
    value: number;
    step: number;
    max: number;
    onChange: (value: number) => void;
    disabled?: boolean;
    /** Names its buttons for tests, as `<action>-less` and `<action>-more`. */
    action: string;
}

/** A number from 0 up, in steps. At either end its button stays where it is, so that a controller does not lose its place. */
export function Stepper({ name, hint, value, step, max, onChange, disabled, action }: StepperProps) {
    const id = useId();
    const button = (to: number, label: string, mark: string, which: string) => (
        <button
            type="button" className="cut focusable" aria-label={label} aria-disabled={disabled || to < 0 || to > max} data-action={`${action}-${which}`}
            onClick={() => !disabled && to >= 0 && to <= max && onChange(to)}
        >
            {mark}
        </button>
    );
    return (
        <div className="stepper" role="group" aria-labelledby={id}>
            <b id={id}>{name}</b>
            {button(value - step, "Fewer", "\u2212", "less")}
            <output>{value}</output>
            {button(value + step, "More", "+", "more")}
            {hint && <span className="hint">{hint}</span>}
        </div>
    );
}

interface ToggleProps {
    name: string;
    hint?: string;
    on: boolean;
    onChange: (on: boolean) => void;
    disabled?: boolean;
    /** Names the switch for tests. */
    action?: string;
}

export function Toggle({ name, hint, on, onChange, disabled, action }: ToggleProps) {
    return (
        <button type="button" role="switch" aria-checked={on} disabled={disabled} className="toggle focusable" data-action={action} onClick={() => onChange(!on)}>
            <span className="words"><b>{name}</b>{hint && <span>{hint}</span>}</span>
            <span className="track cut sunk"><span className="knob cut" /></span>
        </button>
    );
}

interface PickProps {
    /** Names it for tests. */
    pick: string;
    title: string;
    /** What to know about it. */
    children?: ReactNode;
    /** Whether it is the one there is now; left out where none is. */
    chosen?: boolean;
    onPress: () => void;
}

/** One line of a list to pick from. */
export function Pick({ pick, title, children, chosen, onPress }: PickProps) {
    return (
        <button type="button" role={chosen === undefined ? undefined : "radio"} aria-checked={chosen} className="pick cut focusable" data-pick={pick} onClick={onPress}>
            <b>{title}</b>
            {children && <span>{children}</span>}
        </button>
    );
}

/** How far along something is, from 0 to 1; without a value it only shows that it is busy. */
export function Meter({ value, label }: { value?: number; label: string }) {
    const known = value !== undefined;
    return (
        <div
            className={classes("meter cut sunk", !known && "unknown")} role="progressbar" aria-label={label}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? Math.round(value * 100) : undefined}
        >
            <i style={known ? { width: `${Math.min(1, Math.max(0, value)) * 100}%` } : undefined} />
        </div>
    );
}

export interface Column<Row> {
    name: string;
    /** Numbers line up on their last digit. */
    number?: boolean;
    /** Left out where there is little room. */
    extra?: boolean;
    cell: (row: Row) => ReactNode;
}

export function Table<Row>({ columns, rows, rowKey, label }: { columns: Column<Row>[]; rows: Row[]; rowKey: (row: Row) => string | number; label: string }) {
    const looks = ({ number, extra }: Column<Row>) => classes(number && "number", extra && "extra") || undefined;
    return (
        <table className="table" aria-label={label}>
            <thead><tr>{columns.map((column) => <th key={column.name} scope="col" className={looks(column)}>{column.name}</th>)}</tr></thead>
            <tbody>
                {rows.map((row) => (
                    <tr key={rowKey(row)}>{columns.map((column) => <td key={column.name} className={looks(column)}>{column.cell(row)}</td>)}</tr>
                ))}
            </tbody>
        </table>
    );
}

/** A share of a budget as a bar; the number stands beside it in the table. */
export function Bar({ share }: { share: number }) {
    return <div className="bar" aria-hidden><i style={{ width: `${Math.min(1, share) * 100}%` }} /></div>;
}

/** A judgement in a word and a mark, so that it never hangs on the colour alone. */
export function Verdict({ grade, children }: { grade: "good" | "fair" | "bad"; children: ReactNode }) {
    return <span className={classes("verdict", grade)}><Icon name={grade} scale={0.6} />{children}</span>;
}

/** Text as a program wrote it. Follows the end while the person is at the end. */
export function RawText({ lines }: { lines: string[] }) {
    const box = useRef<HTMLDivElement>(null);
    const following = useRef(true);
    useEffect(() => {
        if (following.current && box.current) box.current.scrollTop = box.current.scrollHeight;
    }, [lines]);
    return (
        <div
            ref={box} className="scroll focusable" tabIndex={0} style={{ height: "100%", padding: "10px 14px" }}
            onScroll={({ currentTarget: at }) => { following.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40; }}
        >
            <pre className="raw">{lines.join("\n")}</pre>
        </div>
    );
}

interface DialogProps {
    title: string;
    onClose: () => void;
    actions?: ReactNode;
    children: ReactNode;
}

export function Dialog({ title, onClose, actions, children }: DialogProps) {
    const id = useId();
    const veil = useRef<HTMLDivElement>(null);
    useEffect(() => onBack(onClose), [onClose]);
    // Whoever came without a finger starts at what is chosen now, or at the box to type in, and is back where they were afterwards.
    useEffect(() => {
        const before = document.activeElement as HTMLElement | null;
        const first = (what: string) => veil.current?.querySelector<HTMLElement>(what);
        (first('[aria-checked="true"]') ?? first("input") ?? first("button"))?.focus();
        return () => before?.focus();
    }, []);
    return (
        <div ref={veil} className="veil" data-modal onClick={(event) => event.target === event.currentTarget && onClose()}>
            <div className="dialog cut" role="dialog" aria-modal aria-labelledby={id}>
                <header><h2 id={id}>{title}</h2><Button onPress={onClose}>Close</Button></header>
                <div className="body scroll">{children}</div>
                {actions && <div className="actions">{actions}</div>}
            </div>
        </div>
    );
}

interface AskProps {
    title: string;
    name: string;
    hint?: ReactNode;
    value?: string;
    maxLength?: number;
    check: (value: string) => string | null;
    /** What the button says. */
    action: string;
    onDone: (value: string) => void;
    onClose: () => void;
}

/** Asks for a line of text. */
export function Ask({ title, name, hint, value = "", maxLength, check, action, onDone, onClose }: AskProps) {
    const id = useId();
    const [draft, setDraft] = useState(value);
    const text = draft.trim();
    const problem = text && text !== value ? check(text) : null;
    const ready = text !== "" && text !== value && !problem;
    return (
        <Dialog title={title} onClose={onClose} actions={<Button kind="forward" action="done" disabled={!ready} onPress={() => onDone(text)}>{action}</Button>}>
            <div className="field">
                <label className="name" htmlFor={id}>{name}</label>
                <input
                    id={id} className="text-input cut sunk" value={draft} maxLength={maxLength} autoComplete="off" autoCapitalize="words" spellCheck={false} enterKeyHint="done"
                    onChange={(event) => setDraft(event.target.value)} onFocus={(event) => event.target.select()}
                    onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        event.preventDefault(); // or the button that gets the focus back would be pressed by the same key
                        if (ready) onDone(text);
                    }}
                />
                {problem ? <span className="problem" role="alert">{problem}</span> : hint && <span className="hint">{hint}</span>}
            </div>
        </Dialog>
    );
}

// ---- the back button: whatever opened last closes first ----

const openThings: (() => void)[] = [];

/** `close` is what Back does until the returned function is called. */
export function onBack(close: () => void): () => void {
    openThings.push(close);
    return () => {
        const at = openThings.lastIndexOf(close);
        if (at >= 0) openThings.splice(at, 1);
    };
}

/** True when Back had something to close. */
export function goBack(): boolean {
    const close = openThings.at(-1);
    close?.();
    return close !== undefined;
}

// ---- notes that come and go ----

interface Note { text: string; wrong: boolean; id: number }
let tellNote: (note: Note) => void = () => {};
let notes = 0;

/** A line that shows for a few seconds. */
export const say = (text: string): void => tellNote({ text, wrong: false, id: ++notes });

/** The same for something that did not work; also the handler for any promise that may fail. */
export const complain = (error: unknown): void => tellNote({ text: error instanceof Error ? error.message : String(error), wrong: true, id: ++notes });

export function Notes() {
    const [note, setNote] = useState<Note | null>(null);
    useEffect(() => { tellNote = setNote; return () => { tellNote = () => {}; }; }, []);
    useEffect(() => {
        if (!note) return;
        const timer = setTimeout(() => setNote(null), note.wrong ? 7000 : 3000);
        return () => clearTimeout(timer);
    }, [note]);
    return note && <div className={classes("toast cut", note.wrong && "wrong")} role="status" onClick={() => setNote(null)}>{note.text}</div>;
}

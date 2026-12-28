import { useState } from "react";
import { Ask, Button, Dialog, Pick, complain } from "../kit";
import { day } from "../format";
import { hero, request, saveSettings, useApp } from "../native/bridge";

/** What the server takes for a name (Names.kt). */
const checkName = (name: string) => (/^[A-Za-z0-9]+( +[A-Za-z0-9]+)*$/.test(name) ? null : "Use letters, digits and spaces.");
const LONGEST = 12;

/** Who is played, and what to do about it: another name for the same character, or another character. */
export function CharacterField() {
    const state = useApp();
    const [open, setOpen] = useState<"rename" | "characters" | "create" | null>(null);
    const now = hero(state);
    const known = state.characters ?? [];
    const all = known.includes(now) ? known : [now, ...known];
    const close = () => setOpen(null);
    const ask = (method: "rename" | "create") => (name: string) => { close(); request(method, { name }).catch(complain); };
    const play = (login: string) => { close(); void saveSettings({ character: login }).catch(complain); };

    return (
        <div className="field">
            <span className="name">Character</span>
            <span className="hero">{now.name}</span>
            <div className="buttons">
                <Button action="rename" onPress={() => setOpen("rename")}>Rename</Button>
                <Button action="characters" onPress={() => setOpen("characters")}>Characters</Button>
            </div>
            {now.name !== now.login && <span className="hint">Commands that take a name still know this character as {now.login}.</span>}

            {open === "rename" && <Ask
                title={`Rename ${now.name}`} name="New name" value={now.name} maxLength={LONGEST} check={checkName} action="Rename" onDone={ask("rename")} onClose={close}
                hint="Levels, items and quests stay as they are. You can do this as often as you like."
            />}
            {open === "characters" && <Dialog title="Characters" onClose={close} actions={<Button action="create" onPress={() => setOpen("create")}>New character</Button>}>
                <div className="picks" role="radiogroup" aria-label="Characters">
                    {all.map(({ login, name, level, playedAt }) => (
                        <Pick key={login} pick={login} title={name} chosen={login === now.login} onPress={() => play(login)}>
                            {level ? `Total level ${level}` : "New"}{playedAt && `, played ${day(playedAt)}`}
                        </Pick>
                    ))}
                </div>
            </Dialog>}
            {open === "create" && <Ask
                title="New character" name="Name" maxLength={LONGEST} check={checkName} action="Create" onDone={ask("create")} onClose={close}
                hint={`The new character starts from nothing. ${now.name} stays, under Characters.`}
            />}
        </div>
    );
}

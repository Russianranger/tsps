import { useEffect, useState } from "react";
import { Button, Dialog, Pick, complain } from "../kit";
import { moment, plural } from "../format";
import { request, useApp } from "../native/bridge";
import type { Backup } from "../native/types";

export function BackupField() {
    const [open, setOpen] = useState(false);
    return (
        <div className="field">
            <span className="name">Backup</span>
            <span className="hint">One small file with your characters and settings. Uninstalling the app deletes them, and this file brings them back, on another device too.</span>
            <div className="buttons">
                <Button action="backup" onPress={() => request("backup").catch(complain)}>Save a backup</Button>
                <Button action="restore" onPress={() => setOpen(true)}>Restore</Button>
            </div>
            {open && <ChooseBackup onClose={() => setOpen(false)} />}
        </div>
    );
}

const names = ({ characters }: Backup) => characters.map(({ name }) => name).join(", ") || "Nobody has played yet";
/** Why the app made a copy by itself. Before an update it is the new version that makes it. */
const reasonOf = ({ reason, version }: Backup) => (reason === "update" ? `before version ${version}` : "before a restore");

/** Where to take a backup from: a file, or one of the copies the app has made itself. */
export function ChooseBackup({ onClose }: { onClose: () => void }) {
    const [copies, setCopies] = useState<Backup[]>([]);
    useEffect(() => { request("copies").then(setCopies, complain); }, []);
    const choose = (file?: string) => { onClose(); request("choose", { file }).catch(complain); };
    return (
        <Dialog title="Restore a backup" onClose={onClose} actions={<Button kind="forward" action="choose" onPress={() => choose()}>Choose a file</Button>}>
            <div className="stack">
                <p>A backup takes the place of the world on this device. The world that is here now is kept as a copy, in this list.</p>
                {copies.length > 0 && <div className="picks">
                    {copies.map((copy) => (
                        <Pick key={copy.file} pick={copy.file!} title={moment(copy.madeAt)} onPress={() => choose(copy.file)}>{`Copy from ${reasonOf(copy)}: ${names(copy)}`}</Pick>
                    ))}
                </div>}
            </div>
        </Dialog>
    );
}

/** The backup that has been chosen, for a last look at what it is. */
export function OfferedBackup({ backup }: { backup: Backup }) {
    const { world } = useApp();
    const [wanted, setWanted] = useState(false);
    const down = world.state === "stopped" || world.state === "failed";
    useEffect(() => {
        if (!wanted || !down) return;
        setWanted(false);
        request("restore").catch(complain);
    }, [wanted, down]);
    const restore = () => {
        setWanted(true);
        if (!down) request("stop").catch((error) => { setWanted(false); complain(error); });
    };
    return (
        <Dialog
            title="Restore this backup?" onClose={() => void request("decline").catch(complain)}
            actions={<Button kind="forward" action="confirm" disabled={wanted} onPress={restore}>{wanted ? "Saving the world" : down ? "Restore" : "Stop the world and restore"}</Button>}
        >
            <div className="stack">
                <p>Made on {moment(backup.madeAt)} with version {backup.version}, on {/^[aeiou]/i.test(backup.device) ? "an" : "a"} {backup.device}.</p>
                <p>{backup.characters.length > 0 && `${plural(backup.characters.length, "character", "characters")}: `}{names(backup)}.</p>
                {backup.newer && <p className="warning">It is from a newer version of the app than this one, which may not understand all of it.</p>}
            </div>
        </Dialog>
    );
}

import { Button, Panel, RawText, complain, say } from "../kit";
import { appState, request, useApp } from "../native/bridge";
import { report, reportName } from "../report";

export function LogScreen() {
    const { lines } = useApp();
    const share = async () => request("share", { name: reportName("log"), text: report(appState(), { gameLines: await request("gameLines") }) });
    return (
        <div className="stack tall">
            <div className="bar-of-actions">
                <p className="grow quiet">What the world has written since it last started. Sharing adds the device, the settings and the last trial.</p>
                <Button onPress={() => request("copy", { text: lines.join("\n") }).then(() => say("Log copied")).catch(complain)}>Copy</Button>
                <Button onPress={() => share().catch(complain)}>Share</Button>
            </div>
            <Panel sunk className="fill">
                {lines.length ? <RawText lines={lines} /> : <p className="empty">Nothing yet. The world writes here once it starts.</p>}
            </Panel>
        </div>
    );
}

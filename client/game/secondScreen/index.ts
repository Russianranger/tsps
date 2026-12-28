import type { SecondScreenHandle, SecondScreenHost } from "./SecondScreenPage";

declare global {
    interface Window {
        /** For whoever has a second screen to show the side panels on: `page` is its window, empty and of this origin. */
        openSecondScreen?: (page: Window, host?: SecondScreenHost) => Promise<SecondScreenHandle>;
    }
}

window.openSecondScreen = async (page, host = {}) => {
    const { osrsClient } = window as unknown as { osrsClient?: import("../OsrsClient").OsrsClient };
    if (!osrsClient) throw new Error("There is no game yet");
    return (await import("./SecondScreenPage")).showSecondScreen(osrsClient, page, host);
};

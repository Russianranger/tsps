/** `--px` is one of the game's pixels. The colours are those of the game's own panels and menus. */
export const STYLE = `
* { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
html, body, main { height: 100%; overflow: hidden; background: #211c16; color: #ff981f; touch-action: none; user-select: none; -webkit-user-select: none; }
.second { position: relative; height: 100%; font: calc(var(--px) * 16) "OSRS Plain", "OSRS Small", sans-serif; }
.second canvas { display: block; }
.second [hidden] { display: none; }
.second button { font: inherit; color: inherit; text-align: left; background: none; border: 0; }
.waiting { position: absolute; inset: 0; display: grid; place-items: center; padding: 10%; text-align: center; }
nav { position: absolute; left: 0; right: 0; bottom: 0; display: grid; justify-content: space-between; }
.second nav button { width: calc(var(--px) * 40); height: calc(var(--px) * 40); display: grid; place-items: center; background: center / 100% 100% no-repeat; image-rendering: pixelated; }
nav img { width: calc(var(--px) * 33); height: calc(var(--px) * 36); }
nav svg { width: calc(var(--px) * 30); }
.others { position: absolute; display: flex; flex-direction: column; padding: calc(var(--px) * 9) calc(var(--px) * 7) calc(var(--px) * 7) calc(var(--px) * 9); }
.others h1, .menu h1 { font: calc(var(--px) * 16) "OSRS Bold", sans-serif; }
.others ul { flex: 1; overflow-y: auto; touch-action: pan-y; list-style: none; margin-top: calc(var(--px) * 3); }
.others li button { display: block; width: 100%; padding: calc(var(--px) * 3) calc(var(--px) * 2); border-top: var(--px) solid #2b241b; touch-action: pan-y; }
.others b { display: block; font-weight: normal; color: #fff; }
.others span { color: #ff981f; }
.others i { display: block; font-style: normal; color: #9f9684; }
.veil { position: absolute; inset: 0; display: grid; place-items: center; background: #0009; }
.menu { min-width: calc(var(--px) * 180); max-width: 96%; max-height: 96%; overflow-y: auto; touch-action: pan-y; background: #5d5447; border: var(--px) solid #0e0e0c; padding: var(--px); }
.menu h1 { background: #0e0e0c; color: #5d5447; padding: calc(var(--px) * 3) calc(var(--px) * 6); }
.menu button { display: block; width: 100%; min-height: calc(var(--px) * 27); padding: calc(var(--px) * 4) calc(var(--px) * 8); color: #fff; font-family: "OSRS Bold", sans-serif; border-top: 1px solid #4a4236; }
.menu button:active { background: #453d32; color: #ff0; }
`;

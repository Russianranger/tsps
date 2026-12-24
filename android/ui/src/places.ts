/** The middle of each place the bots go to, for saying where someone is. What is under the ground lies 6400 squares further north. */
const PLACES: [name: string, x: number, y: number][] = [
    ["Grand Exchange", 3165, 3487], ["Varrock", 3213, 3428], ["Varrock mine", 3285, 3366], ["Lumbridge", 3222, 3218],
    ["Lumbridge woods", 3190, 3246], ["Lumbridge farms", 3253, 3275], ["Draynor Village", 3088, 3236], ["Falador", 2965, 3380], ["Edgeville", 3088, 3493],
    ["Al Kharid", 3293, 3180], ["Barbarian Village", 3082, 3420], ["Port Sarim", 3029, 3217], ["Edgeville Dungeon", 3110, 9860],
];

/** From its ditch to the north, a level deeper every 8 squares. */
const WILDERNESS = { west: 2944, east: 3392, south: 3523, north: 3968, levelOne: 3520 };

export function placeOf({ x, y }: { x: number; y: number }): string {
    if (x >= WILDERNESS.west && x < WILDERNESS.east && y >= WILDERNESS.south && y < WILDERNESS.north) return `Wilderness, level ${Math.floor((y - WILDERNESS.levelOne) / 8) + 1}`;
    const near = PLACES.map(([name, px, py]) => ({ name, far: Math.max(Math.abs(px - x), Math.abs(py - y)) })).sort((a, b) => a.far - b.far)[0];
    return near.far <= 45 ? near.name : near.far <= 120 ? `Near ${near.name}` : "Far from town";
}

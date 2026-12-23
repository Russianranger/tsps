/** The middle of each place the townsfolk go to, for saying where someone is. */
const PLACES: [name: string, x: number, y: number][] = [
    ["Grand Exchange", 3165, 3487], ["Varrock", 3213, 3428], ["Varrock mine", 3285, 3366], ["Lumbridge", 3222, 3218],
    ["Lumbridge woods", 3190, 3246], ["Draynor Village", 3088, 3236], ["Falador", 2965, 3380], ["Edgeville", 3088, 3493],
    ["Al Kharid", 3293, 3180], ["Barbarian Village", 3082, 3420], ["Port Sarim", 3029, 3217],
];

export function placeOf({ x, y }: { x: number; y: number }): string {
    const near = PLACES.map(([name, px, py]) => ({ name, far: Math.max(Math.abs(px - x), Math.abs(py - y)) })).sort((a, b) => a.far - b.far)[0];
    return near.far <= 45 ? near.name : near.far <= 120 ? `Near ${near.name}` : "Far from town";
}

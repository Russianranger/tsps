/** A small picture drawn as text, one character a pixel. Without a palette it takes the text's colour. */
export interface Picture {
    rows: string[];
    palette?: Record<string, string>;
}

/** Runs of one colour become one rectangle, so even a large picture is a handful of shapes. */
function shapes({ rows, palette }: Picture): Map<string, string> {
    const paths = new Map<string, string>();
    rows.forEach((row, y) => {
        for (let x = 0; x < row.length; ) {
            const cell = row[x];
            let end = x + 1;
            while (row[end] === cell) end++;
            const colour = palette ? palette[cell] : cell === "." ? undefined : "currentColor";
            if (colour) paths.set(colour, `${paths.get(colour) ?? ""}M${x} ${y}h${end - x}v1h${x - end}z`);
            x = end;
        }
    });
    return paths;
}

/** `scale` is the size of one pixel in the interface's own pixel unit (--u). */
export function Sprite({ picture, scale = 1, label }: { picture: Picture; scale?: number; label?: string }) {
    const width = Math.max(...picture.rows.map((row) => row.length));
    const height = picture.rows.length;
    return (
        <svg
            className="sprite"
            viewBox={`0 0 ${width} ${height}`}
            style={{ width: `calc(var(--u) * ${width * scale})`, height: `calc(var(--u) * ${height * scale})` }}
            shapeRendering="crispEdges"
            role={label ? "img" : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
        >
            {[...shapes(picture)].map(([colour, path]) => <path key={colour} d={path} fill={colour} />)}
        </svg>
    );
}

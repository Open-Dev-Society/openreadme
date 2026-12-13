import { getCloudflareContext } from "@opennextjs/cloudflare";
import { decode } from "fast-png";

// Server only. sharp (a native module) cannot load in a Worker, so the Cloudflare Images binding
// (IMAGES in wrangler.jsonc) decodes, greyscales and resizes; the tone curve runs here on the small grid.
// A portrait becomes a grid of characters chosen by brightness — the trick is
// the aspect correction, since a monospace cell is about twice as tall as wide.

// A short ramp reads as a portrait; a long one reads as noise, because every
// step of brightness becomes a different glyph and the face dissolves into it.
const RAMPS = {
    compact: " .:-=+*#%@",
    blocks: " ░▒▓█",
    dense: " .,:ilwW#@",
} as const;

// The subset of Cloudflare's ImagesBinding used here.
interface ImagesBinding {
    info(stream: ReadableStream): Promise<{ width?: number; height?: number }>;
    input(stream: ReadableStream): {
        transform(t: { width: number; height: number; fit: "squeeze"; saturation: number }): {
            output(o: { format: "image/png" }): Promise<{ response(): Response }>;
        };
    };
}

export type RampName = keyof typeof RAMPS;

export interface AsciiOptions {
    width: number;
    contrast: number;
    ramp: RampName;
    /** Fades the corners so a busy background stops competing with the face. */
    vignette: boolean;
}

export const defaultAsciiOptions: AsciiOptions = {
    width: 46,
    contrast: 1.5,
    ramp: "compact",
    vignette: true,
};

export async function asciiPortrait(
    imageUrl: string,
    options: AsciiOptions = defaultAsciiOptions
): Promise<string> {
    const response = await fetch(imageUrl, {
        headers: { "User-Agent": "OpenReadme" },
        next: { revalidate: 86400 },
    });

    if (!response.ok) {
        throw new Error(`Image fetch failed: ${response.status}`);
    }

    const bytes = await response.arrayBuffer();
    const stream = () => new Response(bytes).body!;
    const { env } = await getCloudflareContext({ async: true });
    const images = (env as unknown as { IMAGES: ImagesBinding }).IMAGES;

    const meta = await images.info(stream());
    if (!meta.width || !meta.height) throw new Error("Unsupported image format");
    const ratio = meta.height / meta.width;

    const width = Math.max(16, Math.min(120, Math.round(options.width)));
    // 0.5 because a character cell is roughly twice as tall as it is wide.
    const height = Math.max(8, Math.round(width * ratio * 0.5));

    // The resize filter already averages away the single noisy pixels sharp's blur(0.6) was for.
    const out = await images
        .input(stream())
        .transform({ width, height, fit: "squeeze", saturation: 0 })
        .output({ format: "image/png" }); // raw "rgb" output is not available in local dev
    const png = decode(new Uint8Array(await out.response().arrayBuffer()));
    if (png.width !== width || png.height !== height) throw new Error("Unexpected image size");

    // normalise() (stretch the 1st..99th percentile to 0..255, as sharp does), then linear(contrast).
    // Saturation 0 makes R = G = B, so the first channel is the grey level (palette PNGs map through it).
    const grey = Array.from({ length: width * height }, (_, i) => {
        const v = Number(png.data[i * png.channels]);
        return png.palette ? png.palette[v][0] : png.depth === 16 ? v >> 8 : v;
    });
    const sorted = [...grey].sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.01)];
    const hi = sorted[Math.ceil(sorted.length * 0.99) - 1];
    const span = Math.max(1, hi - lo);
    const contrast = options.contrast;
    const data = grey.map((v) => {
        const n = Math.min(255, Math.max(0, ((v - lo) * 255) / span));
        return Math.min(255, Math.max(0, n * contrast - 128 * contrast + 128));
    });

    const ramp = RAMPS[options.ramp] ?? RAMPS.compact;

    const rows: string[] = [];
    for (let y = 0; y < height; y++) {
        let row = "";
        for (let x = 0; x < width; x++) {
            let luminance = data[y * width + x] / 255;

            if (options.vignette) {
                // Distance from centre, normalised, then eased so the middle is
                // untouched and only the outer third falls away.
                const dx = (x / (width - 1) - 0.5) * 2;
                const dy = (y / (height - 1) - 0.5) * 2;
                const distance = Math.min(1, Math.hypot(dx, dy) / 1.25);
                luminance *= 1 - Math.pow(distance, 2.6);
            }

            const index = Math.round(Math.max(0, Math.min(1, luminance)) * (ramp.length - 1));
            row += ramp[index];
        }
        // Trailing blanks would widen the card for nothing.
        rows.push(row.replace(/\s+$/, ""));
    }

    return rows.join("\n");
}

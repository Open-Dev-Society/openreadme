import puppeteer from "@cloudflare/puppeteer";
import { getCloudflareContext } from "@opennextjs/cloudflare";

// Cloudflare Browser Rendering (the BROWSER binding in wrangler.jsonc) replaces Puppeteer + @sparticuz/chromium,
// which cannot run inside a Worker. Same page API: newPage, setViewport, setContent/goto, screenshot.
export async function launchBrowser() {
    const { env } = await getCloudflareContext({ async: true });
    const binding = (env as unknown as { BROWSER?: Parameters<typeof puppeteer.launch>[0] }).BROWSER;
    if (!binding) throw new Error("BROWSER binding missing (Cloudflare Browser Rendering)");
    return puppeteer.launch(binding);
}

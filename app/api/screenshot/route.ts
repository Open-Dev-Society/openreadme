import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { launchBrowser } from "@/lib/browser";

export const maxDuration = 45;

export async function GET(req: NextRequest) {
    try {
        const { searchParams } = new URL(req.url);
        const url = searchParams.get("url");

        // Validate URL
        if (!url) {
            return new NextResponse(
                JSON.stringify({ error: "URL parameter is required" }),
                {
                    status: 400,
                    headers: { "Content-Type": "application/json" },
                }
            );
        }

        // Validate URL using zod
        const urlSchema = z.string().url();
        try {
            urlSchema.parse(url);
        } catch {
            return new NextResponse(
                JSON.stringify({ error: "Invalid URL provided" }),
                {
                    status: 400,
                    headers: { "Content-Type": "application/json" },
                }
            );
        }

        const browser = await launchBrowser();
        let screenshot: Uint8Array;
        try {
            const page = await browser.newPage();
            await page.setViewport({
                width: 1920,
                height: 1080,
                deviceScaleFactor: 1,
            });

            await page.goto(url, { waitUntil: "networkidle0" });

            await new Promise((resolve) => setTimeout(resolve, 700));
            screenshot = await page.screenshot({ type: "png" });
        } finally {
            // A Browser Rendering session left open keeps billing browser time until it times out.
            await browser.close();
        }

        return new NextResponse(Buffer.from(screenshot), {
            headers: {
                "Content-Type": "image/png",
                "Cache-Control": "public, max-age=60",
            },
        });

    } catch (error) {
        console.error("Screenshot error:", error);
        return new NextResponse(
            JSON.stringify({
                error: "Internal server error",
                message: "Failed to capture screenshot",
            }),
            {
                status: 500,
                headers: { "Content-Type": "application/json" },
            }
        );
    }
}
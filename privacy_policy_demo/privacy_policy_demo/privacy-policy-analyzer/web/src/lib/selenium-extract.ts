import { Builder, Browser } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";

export type SeleniumPageResult = {
  text: string;
  resolvedUrl: string;
  title: string | undefined;
};

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<\/(p|div|li|h1|h2|h3|h4|br)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Prefer rendered text (SPAs); falls back to stripped HTML source. */
async function readRenderedPolicyText(driver: {
  executeScript<T>(script: string, ...args: unknown[]): Promise<T>;
  getPageSource(): Promise<string>;
}): Promise<string> {
  const innerTextScript = `
    const pick = document.querySelector("main")
      || document.querySelector('[role="main"]')
      || document.querySelector("article")
      || document.body;
    if (!pick) return "";
    return (pick.innerText || pick.textContent || "").trim();
  `;

  const deadline = Date.now() + 14000;
  let best = "";
  while (Date.now() < deadline) {
    const chunk = await driver.executeScript<string>(innerTextScript);
    const t = (chunk ?? "").trim();
    if (t.length > best.length) best = t;
    if (t.length >= 2500) break;
    await new Promise((r) => setTimeout(r, 450));
  }

  const html = await driver.getPageSource();
  const fromHtml = stripHtmlToText(html)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");

  return best.length >= fromHtml.length ? best : fromHtml;
}

export async function extractPageTextWithSelenium(url: string): Promise<SeleniumPageResult> {
  const options = new chrome.Options();
  options.addArguments(
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--window-size=1280,900",
    "--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
  );

  const driver = await new Builder()
    .forBrowser(Browser.CHROME)
    .setChromeOptions(options)
    .build();

  try {
    await driver.manage().setTimeouts({ pageLoad: 60000, script: 30000 });
    await driver.get(url);

    await driver.wait(
      async () =>
        (await driver.executeScript<string | null>("return document.readyState")) === "complete",
      25000,
      "document did not reach readyState complete"
    );

    const resolvedUrl = await driver.getCurrentUrl();
    const titleRaw = await driver.getTitle();
    const title = titleRaw?.trim() || undefined;

    const joined = await readRenderedPolicyText(driver);

    return { text: joined, resolvedUrl, title };
  } finally {
    await driver.quit();
  }
}

import { expect, test } from "vitest";
import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { pdfPageImages } from "@/lib/pdf/pdf-pages";

/** Width and height in pixels from a PNG's header. */
const pngSize = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

test("an oddly large page is drawn smaller instead of filling memory", async () => {
  const pdf = await renderToBuffer(
    <Document>
      <Page size={[14000, 14000]}>
        <Text>Large</Text>
      </Page>
    </Document>,
  );
  const [page] = await pdfPageImages(pdf);
  const { width, height } = pngSize(page.png);
  expect(width * height).toBeLessThanOrEqual(8_100_000);
  expect(page.width).toBe(14000);
}, 30_000);

test("a letter page is drawn at twice its size", async () => {
  const pdf = await renderToBuffer(
    <Document>
      <Page size="LETTER">
        <Text>Letter</Text>
      </Page>
    </Document>,
  );
  const [page] = await pdfPageImages(pdf);
  expect(pngSize(page.png)).toEqual({ width: 1224, height: 1584 });
}, 30_000);

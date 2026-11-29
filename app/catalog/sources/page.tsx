import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, Download } from "lucide-react";

export const metadata:Metadata = { title:"Catalog sources | KiranaConnect" };

export default function CatalogSources() {
  return <main className="wrap operations">
    <div className="ops-title">
      <div>
        <Link className="quiet-button" href="/">KiranaConnect</Link>
        <h1>Catalog sources</h1>
        <p>Download the open reference catalog used to help retailers identify and list products.</p>
      </div>
    </div>
    <section className="panel source-panel" aria-labelledby="open-food-facts">
      <div className="panel-head"><h2 id="open-food-facts">Open Food Facts</h2></div>
      <p>The India-market reference catalog was prepared from Open Food Facts product data. KiranaConnect filters and normalises records for catalog search. See the original database, its terms and contributor information at <a href="https://world.openfoodfacts.org/data">Open Food Facts</a>.</p>
      <p>The database is available under the Open Database Licence 1.0. Individual records are available under the Database Contents Licence 1.0. The export contains the public reference snapshot. Retailers confirm package sizes, prices and stock for their own listings.</p>
      <div className="actions source-actions">
        <a className="button" href="/api/catalog/open-data" download><Download size={17} /> Download reference catalog</a>
        <a className="button outline" href="/api/catalog/open-data?format=manifest" download><BookOpen size={17} /> Download source manifest</a>
      </div>
      <div className="actions">
        <a className="quiet-button" href="/api/catalog/open-data?format=odbl">Open Database Licence</a>
        <a className="quiet-button" href="/api/catalog/open-data?format=dbcl">Database Contents Licence</a>
      </div>
    </section>
  </main>;
}

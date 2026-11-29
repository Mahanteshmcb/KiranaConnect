# Store discovery, catalog photos and barcode pickup

## Customer

1. Open **Compare nearby stores** or **Choose location**. Use **Use current location**, choose an existing address, or tap the map and select **Find stores near this pin**.
2. Compare eligible stores in distance order and select **Shop here**. A store appears only when it is active and its configured delivery radius includes the chosen point. The map shows the current pin and the nearby store markers.
3. Browse the selected store's available categories, search by name or brand, or select **Scan to search**. Categories appear only when that store has an active published listing in them. Products and prices come from that store's published listings.
4. Choose a saved address at checkout. The basket displays product subtotal, base delivery, distance charge and packing or handling where applicable. The server recalculates the total from the saved address and current items before reserving stock. Order history preserves the accepted pricing breakdown.

Store-to-pin distance is straight line. The hosted build uses its PostGIS geography calculation. The local demo uses a spherical calculation. The comparison fee is a preview for the map pin, and checkout quotes the saved street address. Each store has its own basket.

## Retailer and admin

- In **Store settings**, set the radius, base delivery fee, charge per kilometre, packing and handling fee, and minimum order. Distance charges are prorated to the metre and rounded up to a paise.
- In **Inventory**, use **Scan barcode** to find the product, then edit the listing or choose **Photo**. Add up to eight photos, select and reorder them, and save the gallery. Store photos replace the shared catalog gallery for that store; **Use catalog photos** removes the override. Administrators can manage up to eight shared catalog photos.
- In **Inventory → Missing products**, select **Submit missing product**. Enter the product name, unit, label details and any verified manufacturer, origin, MRP, and barcode. Use an active category or propose a new one. Attach an authorised product image if available.
- In **Platform admin → Catalog → Product submissions**, review the product, barcode, category, and image rights. Approving creates the shared product and any accepted new category. The submitting retailer can use **Find approved product** to open the listing flow and set its own price and stock. A previously registered barcode should be found in the existing catalog.

Photos are limited to 4 MB each in JPG, PNG or WebP. The server re-encodes images to WebP and removes original image metadata. Photos stored in the private bucket are served through the app. A store gallery becomes publicly visible when the associated listing is published in an active store. Unpublished submissions remain accessible to the relevant inventory team and administrators. Imported reference records contain no images; add imagery only when you have permission to publish it.

## Delivery pickup

The retailer packs the order and assigns it to a delivery worker. The worker opens **Active deliveries**, accepts the assignment, then uses **Verify pickup**.

- For products with barcodes, scan each ordered unit with the phone camera, a barcode photo, or a handheld scanner that types the code and sends Enter. A printed code can also be entered manually.
- Check the counted quantity for each item without a barcode. Approved substitutions carry their own accepted product code.
- **Confirm pickup and start delivery** submits the scan and count totals. The server checks them against the fulfilled order lines. Incorrect codes or quantities leave the task at pickup. The order progresses to out for delivery after a successful verification.
- Record delivered status or a failed attempt through the existing outcome form. Retailers and support can see whether pickup was verified.

## Hosted validation

- Use an HTTPS origin for mobile camera and geolocation. Verify camera permission, photo decoding and scanner keyboard input on the actual devices and browsers used by stores.
- Configure the private object-storage bucket to accept WebP along with the existing JPEG, PNG and PDF formats. Check cross-store privacy, public rendering of published images, and restoration of the default photo.
- The local map uses OpenStreetMap tiles with visible attribution. Before wider traffic, verify tile-provider coverage, usage terms, and capacity. Confirm radius and fee calculations with participating stores. The location selected for browsing is kept in the current browser session and is not added to the address book unless the customer saves it.
- Exercise uploads, shared-category approval, tax and product-label review, fees, real checkout, substitutions, and delivery verification in the staging release plan.

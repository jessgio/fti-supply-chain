import assert from "node:assert/strict";
import test from "node:test";
import {
  allocateShipmentShipping,
  buildLandedCosts,
  dnComponent,
  matchDeliveryNotes,
  poGoodsCost,
  type LandedWorld,
} from "@/lib/landed-cost/calculate";

test("eflute keeps its own zero unit price beside a taxed unit box", () => {
  const input = world();
  const pack = input.pos.find((po) => po.id === "pack")!;
  pack.invoiceTotal = 33216750;
  pack.payments = [{ amount: 33216750, currency: "IDR", exchangeRate: null }];
  const eflute = pack.lines.find((line) => line.id === "jar-line")!;
  eflute.unitCost = 0;
  eflute.costQty = 10500;
  eflute.qtyOrdered = 10500;
  eflute.receipts = [{ date: "2026-08-01", qty: 10500 }];
  const box = pack.lines.find((line) => line.id === "cap-line")!;
  box.unitCost = 2850;
  box.costQty = 10500;
  box.qtyOrdered = 10500;
  box.receipts = [{ date: "2026-08-01", qty: 10500 }];
  const batch = buildLandedCosts(input).find((product) => product.skuId === "cream")!.batches[0]!;
  assert.equal(batch.parts.find((part) => part.skuId === "jar")!.purchase.idrPerPiece, 0);
  assert.equal(batch.parts.find((part) => part.skuId === "cap")!.purchase.idrPerPiece, 2850);
  assert.equal(batch.purchase.idrPerPiece, 2850);
});

test("a zero unit price stays zero when another line on the order has a price", () => {
  const cost = poGoodsCost({
    currency: "IDR",
    invoiceTotal: 33216750,
    pphAmount: 0,
    lines: [
      { id: "eflute", costQty: 10500, unitCost: 0 },
      { id: "box", costQty: 10500, unitCost: 2850 },
    ],
    payments: [{ amount: 33216750, currency: "IDR", exchangeRate: null }],
  });

  assert.equal(cost.perPiece.eflute, 0);
  assert.equal(cost.lineIdr.eflute, 0);
  assert.equal(cost.lineIdr.box, 33216750);
});

test("withholding is excluded from purchase cost", () => {
  const cost = poGoodsCost({
    currency: "IDR",
    invoiceTotal: 100,
    pphAmount: 0,
    lines: [{ id: "line", costQty: 10, unitCost: 10 }],
    payments: [
      { amount: 98, currency: "IDR", exchangeRate: null, taxWithholding: 2 },
    ],
  });

  assert.equal(cost.basis, "paid");
  assert.equal(cost.totalIdr, 98);
  assert.equal(cost.perPiece.line, 9.8);
});

test("PPh already removed from the invoice is not removed twice", () => {
  const cost = poGoodsCost({
    currency: "IDR",
    invoiceTotal: 98,
    pphAmount: 2,
    lines: [{ id: "line", costQty: 1, unitCost: 100 }],
    payments: [
      { amount: 98, currency: "IDR", exchangeRate: null, taxWithholding: 2 },
    ],
  });

  assert.equal(cost.basis, "paid");
  assert.equal(cost.totalIdr, 98);
});

test("a deposit is scaled up and labeled not fully paid", () => {
  const cost = poGoodsCost({
    currency: "CNY",
    invoiceTotal: 100,
    pphAmount: 0,
    lines: [{ id: "line", costQty: 10, unitCost: 10 }],
    payments: [{ amount: 30, currency: "CNY", exchangeRate: 2500, taxWithholding: 0 }],
  });

  assert.equal(cost.basis, "not_fully_paid");
  assert.equal(cost.totalIdr, 250000);
  assert.equal(cost.perPiece.line, 25000);
});

test("an unpaid rupiah order uses the order price", () => {
  const cost = poGoodsCost({
    currency: "IDR",
    invoiceTotal: 110,
    pphAmount: 0,
    lines: [{ id: "line", costQty: 5, unitCost: 20 }],
    payments: [],
  });

  assert.equal(cost.basis, "not_paid");
  assert.equal(cost.totalIdr, 100);
});

test("an unpaid foreign order does not invent an exchange rate", () => {
  const cost = poGoodsCost({
    currency: "USD",
    invoiceTotal: 10,
    pphAmount: 0,
    lines: [{ id: "line", costQty: 1, unitCost: 10 }],
    payments: [],
  });

  assert.equal(cost.basis, "missing_fx");
  assert.equal(cost.totalIdr, null);
});

test("shipping uses the payment request and flags a historical duplicate", () => {
  const split = allocateShipmentShipping({
    paymentRequestIdr: 100,
    historicalIdr: 80,
    lines: [
      { id: "a", quantity: 1, grossWeightKg: 1 },
      { id: "b", quantity: 1, grossWeightKg: 3 },
    ],
  });

  assert.equal(split.source, "payment_request");
  assert.equal(split.duplicate, true);
  assert.equal(split.lineIdr.a, 25);
  assert.equal(split.lineIdr.b, 75);
});

test("shipping stays blank when gross weight is missing", () => {
  const split = allocateShipmentShipping({
    paymentRequestIdr: null,
    historicalIdr: 100,
    lines: [
      { id: "a", quantity: 5, grossWeightKg: 2 },
      { id: "b", quantity: 5, grossWeightKg: null },
    ],
  });

  assert.equal(split.source, "historical_invoice");
  assert.equal(split.gap, "Gross weight is missing, so shipping was not split.");
  assert.equal(split.lineIdr.a, null);
});

test("a delivery note names the part on that manufacturing run", () => {
  assert.equal(dnComponent("Illipe pot #Unit Box V2"), "UNIT BOX");
  const links = matchDeliveryNotes({
    notes: [
      {
        poId: "run",
        dnNumber: "DN-1",
        deliveryDate: "2026-08-01",
        lines: [{ productName: "Papua Red Fruit Plumping Cream 30ml #Jar" }],
      },
    ],
    fgLinesByPo: {
      run: [{ id: "cream", code: "CREAM", name: "Papua Red Fruit Plumping Cream" }],
    },
    bom: [
      { productSkuId: "cream", packagingSkuId: "jar", qtyPerUnit: 1 },
      { productSkuId: "cream", packagingSkuId: "pump", qtyPerUnit: 1 },
    ],
    parts: {
      jar: { id: "jar", code: "CREAM-JAR", name: "Plumping Cream - JAR" },
      pump: { id: "pump", code: "CREAM-PUMP", name: "Plumping Cream - PUMP" },
    },
  });

  assert.deepEqual(links.map((link) => link.packagingSkuId), ["jar"]);
});

function world(): LandedWorld {
  return {
    skus: [
      { id: "cream", code: "CREAM", name: "Cream", isPackaging: false, isExtract: false },
      { id: "jar", code: "JAR", name: "Cream JAR", isPackaging: true, isExtract: false },
      { id: "cap", code: "CAP", name: "Shared CAP", isPackaging: true, isExtract: false },
      { id: "serum", code: "SERUM", name: "Serum", isPackaging: false, isExtract: false },
      { id: "extract", code: "EXT", name: "Extract", isPackaging: false, isExtract: true },
      { id: "cap-product", code: "HAT", name: "Cap", isPackaging: false, isExtract: false },
    ],
    bom: [
      { productSkuId: "cream", packagingSkuId: "jar", qtyPerUnit: 1 },
      { productSkuId: "cream", packagingSkuId: "cap", qtyPerUnit: 1 },
      { productSkuId: "serum", packagingSkuId: "cap", qtyPerUnit: 1 },
    ],
    formulas: [
      { productSkuId: "cream", extractSkuId: "extract", extractName: "Extract", kgPerUnit: 0.01 },
    ],
    pos: [
      {
        id: "fill",
        number: "PO-FILL",
        supplierName: "Cosmax",
        currency: "IDR",
        invoiceTotal: 100000,
        pphAmount: 0,
        surveyorAmount: null,
        surveyorCurrency: null,
        surveyorExchangeRate: null,
        payments: [{ amount: 100000, currency: "IDR", exchangeRate: null }],
        lines: [
          {
            id: "fill-line",
            skuId: "cream",
            costQty: 10,
            qtyOrdered: 10,
            unitCost: 10000,
            receipts: [{ date: "2026-09-01", qty: 10 }],
          },
        ],
      },
      {
        id: "pack",
        number: "PO-PACK",
        supplierName: "Packer",
        currency: "IDR",
        invoiceTotal: 5000,
        pphAmount: 0,
        surveyorAmount: 1000,
        surveyorCurrency: "IDR",
        surveyorExchangeRate: null,
        payments: [{ amount: 5000, currency: "IDR", exchangeRate: null }],
        lines: [
          {
            id: "jar-line",
            skuId: "jar",
            costQty: 10,
            qtyOrdered: 10,
            unitCost: 200,
            receipts: [{ date: "2026-08-01", qty: 10 }],
          },
          {
            id: "cap-line",
            skuId: "cap",
            costQty: 10,
            qtyOrdered: 10,
            unitCost: 300,
            receipts: [{ date: "2026-08-01", qty: 10 }],
          },
        ],
      },
      {
        id: "extract-po",
        number: "PO-EXT",
        supplierName: "Extract Co",
        currency: "IDR",
        invoiceTotal: 1000,
        pphAmount: 0,
        surveyorAmount: null,
        surveyorCurrency: null,
        surveyorExchangeRate: null,
        payments: [{ amount: 1000, currency: "IDR", exchangeRate: null }],
        lines: [
          {
            id: "extract-line",
            skuId: "extract",
            costQty: 2,
            qtyOrdered: 2,
            unitCost: 500,
            receipts: [{ date: "2026-07-01", qty: 2 }],
          },
        ],
      },
      {
        id: "serum-fill",
        number: "PO-SERUM",
        supplierName: "Cosmax",
        currency: "IDR",
        invoiceTotal: 20000,
        pphAmount: 0,
        surveyorAmount: null,
        surveyorCurrency: null,
        surveyorExchangeRate: null,
        payments: [{ amount: 20000, currency: "IDR", exchangeRate: null }],
        lines: [
          {
            id: "serum-line",
            skuId: "serum",
            costQty: 10,
            qtyOrdered: 10,
            unitCost: 2000,
            receipts: [{ date: "2026-09-15", qty: 10 }],
          },
        ],
      },
    ],
    shipments: [
      {
        id: "ship",
        number: "SH-1",
        deliveryDate: "2026-08-15",
        paymentRequests: [],
        lines: [
          { poLineId: "jar-line", quantity: 10, grossWeightKg: 2 },
          { poLineId: "cap-line", quantity: 10, grossWeightKg: 2 },
        ],
      },
    ],
    historicalInvoices: [
      {
        id: "inv",
        shipmentId: "ship",
        poId: null,
        invoiceNumber: "FWD-1",
        amount: 400,
        currency: "IDR",
        exchangeRate: null,
      },
    ],
    deliveryNotes: [
      {
        poId: "fill",
        dnNumber: "DN-CREAM",
        deliveryDate: "2026-08-20",
        lines: [
          { productName: "Cream #Jar" },
          { productName: "Cream #Cap" },
        ],
      },
    ],
    allocations: [],
    extractSourcing: [
      { fgPoLineId: "fill-line", extractKey: "extract", source: "fti" },
    ],
  };
}

test("a filling batch rolls parts, extract, and the filling fee into one piece", () => {
  const [cream] = buildLandedCosts(world()).filter((product) => product.skuId === "cream");
  assert.ok(cream);
  assert.equal(cream.batches.length, 1);
  const batch = cream.batches[0]!;
  assert.equal(batch.kind, "filling_run");
  assert.equal(batch.piecesReceived, 10);
  assert.equal(batch.filling.idrPerPiece, 10000);
  assert.equal(batch.extract.idrPerPiece, 5);
  assert.equal(batch.parts.every((part) => part.link === "delivery_note"), true);
  assert.equal(batch.surveyor.idrPerPiece, 100);
  assert.equal(batch.shipping.idrPerPiece, 40);
  assert.equal(batch.purchase.idrPerPiece, 500);
  assert.equal(batch.landedPerPiece, 10645);
  assert.equal(batch.shippingDuplicate, false);
});

test("a shared part keeps its full per-piece cost on every product", () => {
  const products = buildLandedCosts(world());
  const cream = products.find((product) => product.skuId === "cream")!;
  const serum = products.find((product) => product.skuId === "serum")!;
  const creamCap = cream.batches[0]!.parts.find((part) => part.skuId === "cap")!;
  const serumCap = serum.batches[0]!.parts.find((part) => part.skuId === "cap")!;
  assert.equal(creamCap.purchase.idrPerPiece, 300);
  assert.equal(serumCap.purchase.idrPerPiece, 300);
  assert.equal(serumCap.link, "average");
  assert.match(serumCap.linkDetail, /No delivery note/);
  assert.match(creamCap.linkDetail, /DN-CREAM/);
});

test("historical shipping is ignored when a payment request exists", () => {
  const input = world();
  input.shipments[0]!.paymentRequests = [
    { amount: 1000, currency: "IDR", exchangeRate: null },
  ];
  const cream = buildLandedCosts(input).find((product) => product.skuId === "cream")!;
  assert.equal(cream.batches[0]!.shippingDuplicate, true);
  assert.equal(cream.batches[0]!.shipping.idrPerPiece, 100);
});

test("a local finished-good delivery is a note until a bill is logged", () => {
  const input = world();
  input.shipments.push({
    id: "local-fg",
    number: "SH-LOC-FG",
    shipmentType: "local",
    deliveryDate: "2026-09-01",
    paymentRequests: [],
    lines: [{ id: "fg-ship", poLineId: "fill-line", quantity: 10, grossWeightKg: null }],
  });
  const cream = buildLandedCosts(input).find((product) => product.skuId === "cream")!;
  assert.equal(cream.batches[0]!.shipping.idrPerPiece, 40);
  assert.equal(cream.batches[0]!.landedPerPiece, 10645);
  assert.match(cream.batches[0]!.shipping.note ?? "", /Shipping not logged yet \(SH-LOC-FG\)/);

  input.historicalInvoices.push({
    id: "free",
    shipmentId: "local-fg",
    poId: null,
    invoiceNumber: "FREE",
    amount: 0,
    currency: "IDR",
    exchangeRate: null,
  });
  const cleared = buildLandedCosts(input).find((product) => product.skuId === "cream")!;
  assert.equal(cleared.batches[0]!.shipping.note, undefined);
  assert.equal(cleared.batches[0]!.shipping.idrPerPiece, 40);
  assert.doesNotMatch(cleared.batches[0]!.shipping.label, /not logged yet/);
});

test("a zero shipping invoice is a real no-charge and clears a packaging gap", () => {
  const input = world();
  input.shipments[0]!.number = "SH-SEA-KH9-20260701-001";
  input.shipments[0]!.lines.forEach((line) => {
    line.grossWeightKg = null;
  });
  input.historicalInvoices[0]!.amount = 0;
  const cream = buildLandedCosts(input).find((product) => product.skuId === "cream")!;
  assert.equal(cream.batches[0]!.shipping.idrPerPiece, 0);
  assert.match(cream.batches[0]!.shipping.label, /No shipping charge/);
  assert.doesNotMatch(cream.batches[0]!.shipping.label, /Gross weight/);
});

test("a shipment invoice with missing weight names the shipment", () => {
  const input = world();
  input.shipments[0]!.lines.forEach((line) => {
    line.grossWeightKg = null;
  });
  input.historicalInvoices[0]!.poId = "fill";
  const cream = buildLandedCosts(input).find((product) => product.skuId === "cream")!;
  assert.match(
    cream.batches[0]!.shipping.label,
    /Gross weight is missing on SH-1/,
  );
  assert.doesNotMatch(cream.batches[0]!.shipping.label, /not logged/);
});

test("an allocation uses the source line's per-piece cost on every run", () => {
  const input = world();
  input.shipments[0]!.lines = [
    { id: "jar-ship", poLineId: "jar-line", quantity: 15, grossWeightKg: 3 },
    { id: "cap-ship", poLineId: "cap-line", quantity: 15, grossWeightKg: 3 },
  ];
  input.pos.find((po) => po.id === "pack")!.lines.forEach((line) => {
    line.costQty = 15;
    line.qtyOrdered = 15;
    line.receipts = [{ date: "2026-08-01", qty: 15 }];
  });
  input.pos.find((po) => po.id === "pack")!.invoiceTotal = 7500;
  input.pos.find((po) => po.id === "pack")!.payments = [
    { amount: 7500, currency: "IDR", exchangeRate: null },
  ];
  input.historicalInvoices[0]!.amount = 600;
  input.allocations = [
    {
      id: "a1",
      shipmentItemId: "jar-ship",
      packagingPoLineId: "jar-line",
      fgPoLineId: "fill-line",
      qty: 10,
    },
    {
      id: "a2",
      shipmentItemId: "cap-ship",
      packagingPoLineId: "cap-line",
      fgPoLineId: "fill-line",
      qty: 10,
    },
    {
      id: "a3",
      shipmentItemId: "jar-ship",
      packagingPoLineId: "jar-line",
      fgPoLineId: "serum-line",
      qty: 5,
    },
    {
      id: "a4",
      shipmentItemId: "cap-ship",
      packagingPoLineId: "cap-line",
      fgPoLineId: "serum-line",
      qty: 5,
    },
  ];

  const products = buildLandedCosts(input);
  const cream = products.find((product) => product.skuId === "cream")!;
  const serum = products.find((product) => product.skuId === "serum")!;
  const creamCap = cream.batches[0]!.parts.find((part) => part.skuId === "cap")!;
  const serumCap = serum.batches[0]!.parts.find((part) => part.skuId === "cap")!;
  assert.equal(creamCap.link, "allocation");
  assert.equal(serumCap.link, "allocation");
  assert.equal(creamCap.purchase.idrPerPiece, serumCap.purchase.idrPerPiece);
  assert.equal(creamCap.shipping.idrPerPiece, serumCap.shipping.idrPerPiece);
  assert.match(creamCap.linkDetail, /remain as buffer/);
});

test("weighted average uses each batch's pieces", () => {
  const input = world();
  input.pos.push({
    id: "fill-2",
    number: "PO-FILL-2",
    supplierName: "Cosmax",
    currency: "IDR",
    invoiceTotal: 200000,
    pphAmount: 0,
    surveyorAmount: null,
    surveyorCurrency: null,
    surveyorExchangeRate: null,
    payments: [{ amount: 200000, currency: "IDR", exchangeRate: null }],
    lines: [
      {
        id: "fill-line-2",
        skuId: "cream",
        costQty: 10,
        qtyOrdered: 10,
        unitCost: 20000,
        receipts: [{ date: "2026-10-01", qty: 30 }],
      },
    ],
  });
  input.extractSourcing = [
    ...(input.extractSourcing ?? []),
    { fgPoLineId: "fill-line-2", extractKey: "extract", source: "fti" },
  ];
  const cream = buildLandedCosts(input).find((product) => product.skuId === "cream")!;
  assert.equal(cream.batches.length, 2);
  assert.equal(cream.weightedPieces, 40);
  assert.ok(cream.weightedAveragePerPiece != null);
  assert.notEqual(cream.batches[0]!.landedPerPiece, cream.batches[1]!.landedPerPiece);
});

test("a purchased extract is found by its code when the formula uses the trade name", () => {
  const input = world();
  input.skus.push({
    id: "ope-code",
    code: "6045758",
    name: "OPE0121",
    isPackaging: false,
    isExtract: true,
  });
  input.formulas = [
    {
      productSkuId: "cream",
      extractId: "ope",
      extractSkuId: "ope-name",
      purchaseSkuIds: ["ope-code"],
      matchTokens: ["6045758", "ope0121"],
      extractName: "OPE0121",
      kgPerUnit: 0.01,
    },
  ];
  input.extractSourcing = [{ fgPoLineId: "fill-line", extractKey: "ope", source: "fti" }];
  const extractPo = input.pos.find((po) => po.id === "extract-po")!;
  extractPo.lines[0]!.skuId = "ope-code";
  const batch = buildLandedCosts(input).find((product) => product.skuId === "cream")!.batches[0]!;
  assert.equal(batch.extracts[0]!.ratePerKg, 500);
  assert.equal(batch.extract.idrPerPiece, 5);
  assert.match(batch.extracts[0]!.label, /Average of OPE0121/);
});

test("an extract with no delivery note stays a gap until someone chooses who supplied it", () => {
  const input = world();
  input.extractSourcing = [];
  const batch = buildLandedCosts(input).find((product) => product.skuId === "cream")!.batches[0]!;
  assert.equal(batch.extract.idrPerPiece, null);
  assert.match(batch.extract.label, /Choose whether FTI or the manufacturer supplied/);
  assert.equal(batch.landedPerPiece, null);
});

test("a delivery note to the manufacturer treats that extract as FTI-supplied", () => {
  const input = world();
  input.extractSourcing = [];
  input.formulas = [
    {
      productSkuId: "cream",
      extractId: "extract",
      extractSkuId: "extract",
      matchTokens: ["ope0121"],
      extractName: "OPE0121",
      kgPerUnit: 0.01,
    },
  ];
  input.extractDeliveries = [{ poId: "fill", tokens: ["OPE0121"] }];
  const batch = buildLandedCosts(input).find((product) => product.skuId === "cream")!.batches[0]!;
  assert.equal(batch.extract.idrPerPiece, 5);
  assert.match(batch.extracts[0]!.label, /Average of OPE0121/);
});

test("manufacturer-supplied extract adds nothing on top of the filling price", () => {
  const input = world();
  input.extractSourcing = [
    { fgPoLineId: "fill-line", extractKey: "extract", source: "manufacturer" },
  ];
  const batch = buildLandedCosts(input).find((product) => product.skuId === "cream")!.batches[0]!;
  assert.equal(batch.extract.idrPerPiece, 0);
  assert.equal(batch.extracts[0]!.label, "Included in manufacturer price.");
  assert.equal(batch.landedPerPiece, 10640);
});

test("an allocated extract lot uses that lot's price and a later formula version", () => {
  const input = world();
  input.pos.push({
    id: "extract-po-2",
    number: "PO-EXT-2",
    orderDate: "2026-06-01",
    supplierName: "Extract Co",
    currency: "IDR",
    invoiceTotal: 4000,
    pphAmount: 0,
    surveyorAmount: null,
    surveyorCurrency: null,
    surveyorExchangeRate: null,
    payments: [{ amount: 4000, currency: "IDR", exchangeRate: null }],
    lines: [
      {
        id: "extract-line-2",
        skuId: "extract",
        costQty: 2,
        qtyOrdered: 2,
        unitCost: 2000,
        receipts: [{ date: "2026-06-15", qty: 2 }],
      },
    ],
  });
  input.extractAllocations = [
    { fgPoLineId: "fill-line", extractPoLineId: "extract-line-2", kg: 1 },
  ];
  input.formulas.push({
    productSkuId: "cream",
    extractId: "extract",
    extractSkuId: "extract",
    extractName: "Extract",
    kgPerUnit: 0.02,
    effectiveFrom: "2026-09-01",
  });
  const batch = buildLandedCosts(input).find((product) => product.skuId === "cream")!.batches[0]!;
  assert.equal(batch.extracts[0]!.kgPerUnit, 0.02);
  assert.equal(batch.extracts[0]!.ratePerKg, 2000);
  assert.match(batch.extracts[0]!.label, /Allocated from PO-EXT-2/);
  assert.equal(batch.extract.idrPerPiece, 40);
});

test("a historical extract purchase joins the received-on-or-before average", () => {
  const input = world();
  input.formulas = input.formulas.map((formula) => ({ ...formula, extractId: "extract" }));
  input.historicalExtractPurchases = [
    {
      id: "hist",
      extractId: "extract",
      supplierName: "Old supplier",
      purchasedOn: "2026-01-01",
      kg: 2,
      amount: 4000,
      currency: "IDR",
      exchangeRate: null,
    },
  ];
  const batch = buildLandedCosts(input).find((product) => product.skuId === "cream")!.batches[0]!;
  assert.equal(batch.extracts[0]!.ratePerKg, 1250);
  assert.match(batch.extracts[0]!.label, /historical purchase/i);
});

test("a purchase ordered after the batch is not treated as already bought", () => {
  const input = world();
  const extractPo = input.pos.find((po) => po.id === "extract-po")!;
  extractPo.orderDate = "2026-12-01";
  extractPo.lines[0]!.receipts = [{ date: "2026-12-02", qty: 2 }];
  const batch = buildLandedCosts(input).find((product) => product.skuId === "cream")!.batches[0]!;
  assert.match(batch.extracts[0]!.label, /has not been purchased/);
  assert.equal(batch.extract.idrPerPiece, null);
});

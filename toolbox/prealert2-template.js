// DHL provider template v1.2.1: keep one row per iWMS packing goods detail.
globalThis.Prealert2Template = (() => {
  const headings = [
    'AWB number (waybill)', 'Piece ID number', 'UN/ID', 'UN/ID Number',
    'Proper shipping name', 'Class / Div', 'Subhazard', 'Packing Group',
    'Description Text', 'Packing Instruction', 'LTD QTY / PAX / CAO',
    'Quantity per package', 'UOM', 'Gross Weight (Y)', 'Overpack (Y)',
    'Number of Package (For Overpack only)', 'Type of package', 'LQ/ADR/NR',
  ];
  const top = ['*Mandatory Field', '', '', '', '', '', '', '', '', '', 'IATA', '', '',
    'Put "Y" if applicable', 'Put "Y" if applicable', '', 'ADR only', 'ADR only'];
  const value = (input) => input == null ? '' : String(input).trim();
  function decimal(input) {
    const text = value(input);
    if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
    const places = (text.split('.')[1] || '').length;
    if (places > 9) return null;
    return { integer: BigInt(text.replace('.', '')), places };
  }
  function packageWeight(weight, quantity, unit) {
    const w = decimal(weight);
    const q = decimal(quantity);
    if (!w || !q || q.integer <= 0n) return null;
    const normalizedUnit = value(unit).toLowerCase();
    if (normalizedUnit && !['kg', 'kgs', 'kilogram', 'kilograms', 'g', 'gram', 'grams'].includes(normalizedUnit)) return null;
    const factor = ['g', 'gram', 'grams'].includes(normalizedUnit) ? 3 : 0;
    const places = w.places + q.places + factor;
    const total = w.integer * q.integer;
    const divisor = 10n ** BigInt(places);
    const result = Number(total) / Number(divisor);
    return Number.isFinite(result) ? result : null;
  }
  function build(rows) {
    const data = [top, headings];
    const issues = [];
    const quantities = [];
    let ordinarySkipped = 0;
    rows.forEach((row, index) => {
      const code = value(row.dangerousCode).toUpperCase().replace(/\s+/g, '');
      const flag = value(row.dangerProductFlag).toLowerCase();
      if (!code && (flag === 'false' || flag === '0' || flag === 'n' || flag === 'no')) {
        ordinarySkipped += 1;
        return;
      }
      const un = /^UN(\d{4})$/.exec(code);
      const weight = packageWeight(row.batteryNetWeight, row.quantity, row.weightUnit);
      const missing = [];
      if (!value(row.masterTrackingNumber)) missing.push('AWB');
      if (!value(row.childTrackingNumber)) missing.push('Piece ID');
      if (!un) missing.push('UN code');
      if (!value(row.properShippingName)) missing.push('Proper shipping name');
      if (!value(row.mainDangerClass)) missing.push('Class / Div');
      if (weight === null) missing.push('电池净重、实装件数或重量单位');
      if (missing.length) {
        issues.push(`第 ${index + 1} 行（${value(row.childTrackingNumber) || '无 Piece ID'}）：缺少 ${missing.join('、')}`);
        return;
      }
      const cells = Array(18).fill('');
      cells[0] = value(row.masterTrackingNumber);
      cells[1] = value(row.childTrackingNumber);
      cells[2] = 'UN';
      cells[3] = un[1];
      cells[4] = value(row.properShippingName);
      cells[5] = value(row.mainDangerClass);
      cells[11] = weight;
      cells[12] = 'kg';
      data.push(cells);
      quantities.push(value(row.quantity));
    });
    return { data, issues, quantities, ordinarySkipped, exported: data.length - 2 };
  }
  return { headings, build, packageWeight };
})();

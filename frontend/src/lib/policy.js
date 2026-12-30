// Only import labelled values. Leave ambiguous fields for the farmer to confirm.
const labels = {
  policy: /^(?:policy|application|certificate)\s*(?:number|no\.?|id|reference)$/i,
  name: /^(?:farm name|name of farm|plot name)$/i,
  village: /^(?:village|village name)$/i,
  crop: /^(?:crop|crop name|insured crop|crop insured)$/i,
  plot: /^(?:survey|plot|gat|khasra)\s*(?:number|no\.?|id)$/i,
  season: /^(?:crop )?season$/i,
  lat: /^latitude$/i, lng: /^longitude$/i,
  area: /^(?:insured |farm )?area\s*\(?(acres?|ac|ha|hectares?)\)?$/i
};

export function extractFields(items) {
  const values = {};
  const tokens = items.map(item => item.trim()).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const [label, inline] = tokens[i].split(/\s*[:：]\s*/, 2);
    const key = Object.keys(labels).find(k => labels[k].test(label));
    if (!key) continue;
    let value = inline || tokens[i+1];
    if (value === ':') value = tokens[i+2];
    if (!value || value.length > 120 || Object.values(labels).some(rule => rule.test(value))) continue;
    if (['lat','lng','area'].includes(key)) {
      if (!/^-?\d+(\.\d+)?$/.test(value)) continue;
      if (key === 'area' && /ha|hectare/i.test(label)) value = (Number(value)*2.47105381).toFixed(2);
    }
    values[key] = key in values && values[key] !== value ? null : value;
  }
  return Object.fromEntries(Object.entries(values).filter(([,v]) => v));
}

export async function readPolicy(file) {
  if (file.size > 5 * 1024 * 1024) throw new Error('File too large');
  const pdf = await import('pdfjs-dist');
  pdf.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const task = pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false,
    disableFontFace: true, useWorkerFetch: false, stopAtErrors: true });
  const tokens = [];
  try {
    const doc = await task.promise;
    for (let i = 1; i <= Math.min(doc.numPages, 5); i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      tokens.push(...content.items.slice(0, 4000).map(item => item.str || ''));
      page.cleanup();
    }
    return extractFields(tokens);
  } finally {
    await task.destroy();
  }
}

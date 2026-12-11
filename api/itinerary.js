const SHEET = '1zJFe-BrAjXMejWb8_YduJrRCsG00NESJA3vT7HKnZqA';

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Metode tidak didukung.' });
  try {
    const response = await fetch(`https://docs.google.com/spreadsheets/d/${SHEET}/export?format=csv&gid=0`, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Google Sheets merespons ${response.status}.`);
    const csv = await response.text();
    if (!/^\ufeff?Date,Start,End,Activity,/i.test(csv)) throw new Error('Header CSV itinerary tidak dikenali. Cek akses Viewer dan tab pertama.');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return res.status(200).send(csv);
  } catch (error) {
    return res.status(502).json({ error: error.message });
  }
};

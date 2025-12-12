// Agricultural Price Trend Visualizer - app.js
// Drop in the same folder as index.html & styles.css

// ----- Utilities -----
function parseCSV(text) {
  // simple CSV -> array of objects (handles quoted fields)
  const rows = text.trim().split(/\r?\n/).map(r =>
    r.match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g)
      ?.map(c => c.replace(/^"(.*)"$/, '$1')) || []
  );
  const headers = rows.shift().map(h => h.toLowerCase());
  return rows.map(r => {
    const obj = {};
    headers.forEach((h, i) => obj[h] = (r[i] ?? '').trim());
    return obj;
  });
}
function isoDate(d){ const dt=new Date(d); return isNaN(dt)?null:dt.toISOString().slice(0,10); }
function toNumber(v){ const n = Number(String(v).replace(/[^0-9.-]+/g,'')); return isFinite(n)?n:NaN; }
function movingAverage(arr, w){ if(w<=1) return arr.slice(); const res=[]; for(let i=0;i<arr.length;i++){ let s=0,c=0; for(let j=Math.max(0,i-w+1); j<=i; j++){ if(!isNaN(arr[j])){s+=arr[j];c++} } res.push(c? s/c : NaN); } return res; }

// ----- State & DOM -----
let rawData = [];
let chart = null;

const fileInput = document.getElementById('fileInput');
const loadSample = document.getElementById('loadSample');
const resetBtn = document.getElementById('reset');
const commoditySelect = document.getElementById('commoditySelect');
const marketSelect = document.getElementById('marketSelect');
const startDate = document.getElementById('startDate');
const endDate = document.getElementById('endDate');
const smoothing = document.getElementById('smoothing');
const updateBtn = document.getElementById('update');
const exportBtn = document.getElementById('export');
const dataTableBody = document.querySelector('#dataTable tbody');
const avgPriceEl = document.getElementById('avgPrice');
const minPriceEl = document.getElementById('minPrice');
const maxPriceEl = document.getElementById('maxPrice');
const showAll = document.getElementById('showAll');
const top5 = document.getElementById('top5');
const downloadCsv = document.getElementById('downloadCsv');

// ----- Sample data -----
const SAMPLE = `date,market,commodity,price
2025-01-01,Market A,Tomato,22
2025-01-02,Market A,Tomato,24
2025-01-03,Market A,Tomato,20
2025-01-04,Market A,Tomato,21
2025-01-05,Market A,Tomato,23
2025-01-01,Market B,Tomato,25
2025-01-02,Market B,Tomato,26
2025-01-03,Market B,Tomato,24
2025-01-04,Market B,Tomato,27
2025-01-05,Market B,Tomato,26
2025-01-01,Market A,Potato,18
2025-01-02,Market A,Potato,17
2025-01-03,Market A,Potato,16
2025-01-04,Market A,Potato,17
2025-01-05,Market A,Potato,19
2025-01-01,Market B,Potato,20
2025-01-02,Market B,Potato,19
2025-01-03,Market B,Potato,18
2025-01-04,Market B,Potato,20
2025-01-05,Market B,Potato,21
`;

// ----- Handlers -----
fileInput.addEventListener('change', e => {
  const f = e.target.files[0];
  if(!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = parseCSV(reader.result);
      rawData = normalize(parsed);
      populateControls();
      render();
    } catch(err) { alert('CSV parse error: ' + err.message); }
  };
  reader.readAsText(f);
});

loadSample.addEventListener('click', () => {
  rawData = normalize(parseCSV(SAMPLE));
  populateControls();
  render();
});

resetBtn.addEventListener('click', () => {
  rawData = [];
  commoditySelect.innerHTML = '<option value="">— all —</option>';
  marketSelect.innerHTML = '<option value="">— all —</option>';
  startDate.value = endDate.value = smoothing.value = '';
  updateChart([], [], 'No data');
  dataTableBody.innerHTML = '';
  avgPriceEl.textContent = minPriceEl.textContent = maxPriceEl.textContent = '—';
});

updateBtn.addEventListener('click', render);
exportBtn.addEventListener('click', () => {
  if(!chart) return alert('Nothing to export');
  const a = document.createElement('a');
  a.href = chart.toBase64Image();
  a.download = 'price-chart.png';
  a.click();
});

showAll.addEventListener('click', () => { commoditySelect.value=''; marketSelect.value=''; render(); });
top5.addEventListener('click', showTop5);
downloadCsv.addEventListener('click', downloadFilteredCSV);

// ----- Core -----
function normalize(rows) {
  return rows.map(r => ({
    date: isoDate(r.date || r.datetime || r.day || ''),
    market: (r.market || r.location || r.mkt || '').trim(),
    commodity: (r.commodity || r.item || r.product || '').trim(),
    price: toNumber(r.price || r.value || r.rate || '')
  })).filter(r => r.date && r.commodity && !isNaN(r.price));
}

function populateControls() {
  const commodities = [...new Set(rawData.map(r=>r.commodity))].sort();
  const markets = [...new Set(rawData.map(r=>r.market))].sort();
  commoditySelect.innerHTML = '<option value="">— all —</option>' + commodities.map(c=>`<option value="${c}">${c}</option>`).join('');
  marketSelect.innerHTML = '<option value="">— all —</option>' + markets.map(m=>`<option value="${m}">${m}</option>`).join('');
  const dates = rawData.map(r=>r.date).filter(Boolean).sort();
  if(dates.length){ startDate.value = startDate.value || dates[0]; endDate.value = endDate.value || dates[dates.length-1]; }
}

function filterData() {
  const comm = commoditySelect.value;
  const mkt = marketSelect.value;
  const from = startDate.value;
  const to = endDate.value;
  return rawData.filter(r => {
    if(comm && r.commodity !== comm) return false;
    if(mkt && r.market !== mkt) return false;
    if(from && r.date < from) return false;
    if(to && r.date > to) return false;
    return true;
  }).sort((a,b) => a.date.localeCompare(b.date));
}

function aggregateForChart(rows) {
  // if commodity selected -> series per market; else series per commodity
  const commSelected = !!commoditySelect.value;
  const keyField = commSelected ? 'market' : 'commodity';
  const datesSet = new Set(rows.map(r=>r.date));
  const dates = Array.from(datesSet).sort();
  const groups = {};
  rows.forEach(r => {
    const key = r[keyField] || '(unknown)';
    groups[key] = groups[key] || {};
    groups[key][r.date] = groups[key][r.date] || [];
    groups[key][r.date].push(r.price);
  });
  const datasets = Object.entries(groups).map(([label, mapped]) => ({
    label,
    data: dates.map(d => {
      const arr = mapped[d];
      if(!arr) return NaN;
      return arr.reduce((s,x)=>s+x,0)/arr.length;
    })
  }));
  return { dates, datasets };
}

function updateChart(labels, datasets, title) {
  const ctx = document.getElementById('priceChart').getContext('2d');
  const cfg = {
    type: 'line',
    data: {
      labels,
      datasets: datasets.map((d,i)=>({
        label: d.label,
        data: d.data,
        tension: 0.25,
        borderWidth: 2,
        pointRadius: 2,
        fill: false,
        borderColor: `hsl(${(i*67)%360} 80% 60%)`
      }))
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        title: { display: !!title, text: title, color:'#dbeafe' },
        legend: { position: 'bottom', labels: { color:'#cfe8ff' } },
        tooltip: { mode: 'index', intersect: false }
      },
      interaction: { mode:'nearest', axis:'x', intersect:false },
      scales: {
        x: { title: { display: true, text: 'Date' }, ticks: { color:'#cfe8ff' } },
        y: { title: { display: true, text: 'Price' }, ticks: { color:'#cfe8ff' } }
      }
    }
  };
  if(chart) chart.destroy();
  chart = new Chart(ctx, cfg);
}

function render() {
  const filtered = filterData();
  if(!filtered.length) {
    updateChart([], [], 'No data');
    dataTableBody.innerHTML = '';
    avgPriceEl.textContent = minPriceEl.textContent = maxPriceEl.textContent = '—';
    return;
  }

  // table (latest 30)
  dataTableBody.innerHTML = filtered.slice(-30).reverse().map(r =>
    `<tr><td>${r.date}</td><td>${r.market}</td><td>${r.commodity}</td><td>${Number(r.price).toFixed(2)}</td></tr>`
  ).join('');

  // stats
  const prices = filtered.map(r=>r.price).filter(p=>!isNaN(p));
  const avg = prices.reduce((s,x)=>s+x,0)/prices.length;
  avgPriceEl.textContent = isFinite(avg) ? avg.toFixed(2) : '—';
  minPriceEl.textContent = isFinite(Math.min(...prices)) ? Math.min(...prices).toFixed(2) : '—';
  maxPriceEl.textContent = isFinite(Math.max(...prices)) ? Math.max(...prices).toFixed(2) : '—';

  // chart
  const { dates, datasets } = aggregateForChart(filtered);
  const window = Math.max(1, parseInt(smoothing.value) || 1);
  const processed = datasets.map(d => ({ label:d.label, data: movingAverage(d.data, window) }));
  updateChart(dates, processed, `${commoditySelect.value || 'All Commodities'} — ${marketSelect.value || 'All Markets'}`);
}

function showTop5() {
  const byComm = {};
  rawData.forEach(r => {
    if(!r.commodity) return;
    byComm[r.commodity] = byComm[r.commodity] || { sum:0, count:0 };
    byComm[r.commodity].sum += r.price;
    byComm[r.commodity].count += 1;
  });
  const arr = Object.entries(byComm).map(([k,v]) => ({ commodity:k, avg: v.sum/v.count }))
    .sort((a,b) => b.avg - a.avg).slice(0,5);
  if(arr.length === 0) return alert('No data');
  commoditySelect.innerHTML = '<option value="">— all —</option>' + arr.map(a => `<option value="${a.commodity}">${a.commodity}</option>`).join('');
  commoditySelect.value = arr[0].commodity;
  render();
}

function downloadFilteredCSV() {
  const filtered = filterData();
  if(!filtered.length) return alert('No data to download');
  const header = 'date,market,commodity,price\n';
  const body = filtered.map(r => `${r.date},"${r.market}","${r.commodity}",${Number(r.price).toFixed(2)}`).join('\n');
  const blob = new Blob([header + body], { type:'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'filtered.csv';
  a.click();
}

// ----- Init with sample -----
(function init(){
  rawData = normalize(parseCSV(SAMPLE));
  populateControls();
  render();
})();

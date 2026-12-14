// factorial-serving-v1/cells.csv. Four paired cache-on/cache-off ratios per cell.
// In table order: RTX 4090 then A100, 1.5B then 7B, shared then unique prefixes.
(() => {
  const section = document.getElementById("inference-systems");
  const picker = section?.querySelector(".gpu-concurrency");
  const cells = section?.querySelectorAll(".case-measurements tbody td");
  if (!picker || cells.length !== 8 || !picker.hidden) return;
  const means = {
    1: [1.010502, 0.991608, 1.013277, 1.004518, 1.010379, 0.995649, 1.01785, 0.998315],
    4: [1.028316, 0.996854, 1.062582, 1.004091, 1.02444, 0.997055, 1.068487, 0.998925],
    16: [1.136208, 0.992259, 1.255045, 1.008044, 1.110861, 0.992989, 1.247804, 1.004568],
    32: [1.285251, 1.001796, 1.469748, 1.010436, 1.226598, 1.003371, 1.459479, 1.004025],
  };
  const lead = section.querySelector(".cache-lead");
  const caption = section.querySelector(".case-measurements caption");
  const tracks = Array.from(cells, (cell) => {
    const number = document.createElement("span");
    const track = document.createElement("span");
    track.className = "gpu-track";
    track.setAttribute("aria-hidden", "true");
    cell.replaceChildren(number, track);
    return { number, track };
  });
  const render = () => {
    const load = picker.querySelector("input:checked").value;
    const data = means[load];
    data.forEach((value, i) => {
      const { number, track } = tracks[i];
      number.textContent = value.toFixed(3) + "×";
      // Fixed scale from 0.95 to 1.50. The tick marks no change at 1.00.
      track.style.setProperty("--gain", (100 * (value - 1) / 0.55) + "%");
    });
    const shared = data.filter((_, i) => i % 2 === 0);
    const min = Math.min(...shared).toFixed(2);
    const max = Math.max(...shared).toFixed(2);
    const scenario = load === "1" ? "With one request at a time" : "At " + load + " concurrent requests";
    lead.textContent = scenario + ", shared prefixes yielded " + min + "–" + max +
      "× the uncached throughput. Distinct document IDs stayed near 1×.";
  };
  caption.textContent = "Mean throughput ratio over four runs. Each tick marks the uncached rate (1×).";
  lead.setAttribute("aria-live", "polite");
  picker.addEventListener("change", render);
  render();
  picker.hidden = false;
})();

// Joint means from the published matched rows. Each stack uses its own baseline.
(() => {
  const picker = document.getElementById('decode-repeat');
  if (!picker) return;
  const series = [
  [
    [
      1.9235442420416666,
      3.46254087825,
      12,
      48
    ],
    [
      2.31521570484375,
      1.159951169125,
      40,
      96
    ]
  ],
  [
    [
      1.85398987925,
      3.3563643358333333,
      3,
      12
    ],
    [
      2.389266011666667,
      1.1042600122916666,
      10,
      24
    ]
  ],
  [
    [
      1.9006145805,
      3.389185357166667,
      3,
      12
    ],
    [
      2.2760711688333335,
      1.15784988275,
      10,
      24
    ]
  ],
  [
    [
      1.9442972176666666,
      3.47368029575,
      3,
      12
    ],
    [
      2.2603646801666666,
      1.2366711342916668,
      10,
      24
    ]
  ],
  [
    [
      1.99527529075,
      3.63093352425,
      3,
      12
    ],
    [
      2.3351609587083333,
      1.1410236471666666,
      10,
      24
    ]
  ]
];
  const panels = document.querySelectorAll('#inference-systems .decode-panel');
  function render() {
    const rows = series[Number(picker.value)];
    panels.forEach((panel, i) => {
      const [a,b,matched,total] = rows[i];
      const delta = 100 * (b / a - 1);
      panel.querySelectorAll('.decode-track').forEach((track, arm) => {
        const value = arm ? b : a;
        track.querySelector('i').style.setProperty('--pct', value / 4 * 100 + '%');
        track.querySelector('output').textContent = value.toFixed(3) + ' s';
      });
      panel.querySelector('strong').textContent = Math.abs(delta).toFixed(1) + '% ' + (delta < 0 ? 'less' : 'more') + ' time';
      panel.querySelector('.decode-match').textContent = matched + ' of ' + total + ' pairs matched token for token.';
    });
  }
  picker.addEventListener('change', render);
  render();
  picker.parentElement.hidden = false;
})();

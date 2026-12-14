// The two explicit optimal witnesses from Appendix A. The accompanying
// Python check verifies the optima over the full class at each budget.
(() => {
  const byId = id => document.getElementById(id);
  const budget = byId("budget");
  // A signed character returns +1 for even parity and -1 for odd parity.
  const sign = bit => bit ? -1 : 1;
  const labels = Array.from({length:32}, (_,i) => {
    const [t,a,u,b,c] = Array.from(i.toString(2).padStart(5,"0"), Number);
    const x = u ^ (b & c);
    const fourA = (sign(u) + sign(u^b) + sign(u^c) - sign(u^b^c)) / 2;
    const fourB = (sign(a) + sign(t^a) + sign(u) - sign(t^u)) / 2;
    return {x:sign(x), y:sign(t ? x : a), parityX:sign(u), parityY:sign(a), fourA, fourB};
  });
  function draw(grid, field, missed) {
    const count = missed.filter(Boolean).length;
    grid.replaceChildren(...missed.map(error => {
      const square = document.createElement("span");
      if (error) square.className = "error";
      return square;
    }));
    field.textContent = count+" of 32 errors · "+(count/32*100)+"%";
  }
  function render() {
    const four = budget.querySelector(":checked").value === "4";
    draw(byId("grid-a"),byId("first"),labels.map(r=>r.x !== (four ? r.fourA : r.parityX)));
    draw(byId("grid-b"),byId("second"),labels.map(r=>r.y !== (four ? r.fourB : r.parityY)));
    byId("explanation").textContent = four ?
      "Four terms fit A exactly. Even the best four-term fit for B misses four inputs." :
      "Both rules have 25% error with one term. Allowing two or three terms gives the same minimum error.";
  }
  budget.addEventListener("change",render);
  window.addEventListener("pageshow",render);
  render();
  budget.hidden=false;
})();

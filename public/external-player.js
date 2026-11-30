(function () {
  var button = document.getElementById("close");
  if (!button) return;
  button.addEventListener("click", function (event) {
    event.preventDefault();
    event.stopPropagation();
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== "function") return;
    Promise.resolve(internals.invoke("set_external_player", { url: null })).catch(function () {});
  });
})();

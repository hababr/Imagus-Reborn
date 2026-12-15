(function () {
    const css = localStorage.getItem("customCssOptions");
    if (css) {
        const styleEl = document.createElement("style");
        styleEl.id = "customCssOptions_style";
        styleEl.textContent = css;
        document.documentElement.appendChild(styleEl);
    }
})();

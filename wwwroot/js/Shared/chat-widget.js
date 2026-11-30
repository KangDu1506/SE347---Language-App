(() => {
    const widget = document.querySelector(".chat-widget");
    if (!widget) return;

    const launcher = widget.querySelector(".chat-widget__launcher");
    const backdrop = widget.querySelector(".chat-widget__backdrop");
    const closeButton = widget.querySelector(".chat-widget__close");

    const closeDialog = () => {
        backdrop.hidden = true;
        widget.classList.remove("is-open");
        launcher.focus();
    };

    launcher.addEventListener("click", () => {
        backdrop.hidden = false;
        widget.classList.add("is-open");
        closeButton.focus();
    });

    closeButton.addEventListener("click", closeDialog);
    backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) closeDialog();
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !backdrop.hidden) closeDialog();
    });
})();

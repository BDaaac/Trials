// Собранная программа не принимает ключ -r, поэтому увозим её окна за край экрана сразу после запуска, до показа.
export const away = (app) => app.evaluate(({ BrowserWindow }) => {
  const p = BrowserWindow.prototype;
  p.maximize = function () {};
  p.show = function () {
    this.setSkipTaskbar(true);
    this.setBounds({ x: -6000, y: 0, width: 1672, height: 941 });
    this.showInactive();
  };
  p.focus = function () {};
  for (const w of BrowserWindow.getAllWindows()) if (w.isVisible()) w.show();
});

// Проверочное окно живёт за краем экрана и не отнимает у человека фокус. Подключается ключом -r только из probe.mjs.
const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const p = BrowserWindow.prototype;
p.maximize = function () {};
p.show = function () {
  this.setSkipTaskbar(true);
  this.setBounds({ x: -6000, y: 0, width: 1672, height: 941 });
  this.showInactive();
};

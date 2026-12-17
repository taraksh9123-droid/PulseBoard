# Pulseboard

Pulseboard is a live Windows performance dashboard for CPU and GPU utilization, temperatures, memory, disk activity, network throughput, running processes, and hardware inventory.

The dashboard and monitor run locally on your PC. No account, cloud service, or third-party package installation is required for the basic metrics.

## Features

- Live CPU, memory, disk, and network metrics
- CPU and GPU utilization history charts
- Top processes by CPU usage
- Hardware inventory for system, processor, memory, storage, graphics, and network devices
- Optional CPU and GPU temperature readings
- Responsive layout for desktop, tablet, and mobile screens

## Requirements

- Windows with Windows PowerShell and `curl.exe`
- LibreHardwareMonitor or OpenHardwareMonitor for temperature readings and supported GPU utilization sensors

Without a hardware sensor provider, the dashboard still displays the Windows performance counters and hardware inventory; temperature and some GPU readings are shown as unavailable.

## Run

For a packaged installation, run `Pulseboard-Setup-1.0.0.exe`, then launch Pulseboard from the Start menu or desktop shortcut. To build the installer yourself, see [Build the Windows installer](#build-the-windows-installer).

To run from source instead:

1. Download or clone this repository onto the Windows PC you want to monitor.
2. Double-click `Click to Open.bat`.
3. Pulseboard opens in your default browser at <http://localhost:8765/>.

The launcher starts the local PowerShell monitor if it is not already running, waits for it to become available, and then opens the dashboard. Keep the monitor's PowerShell window open while using Pulseboard. If startup fails, check that window for the error.

## Optional: enable hardware sensors

1. Install and start [LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) with its WMI interface enabled. OpenHardwareMonitor may also work if it exposes its WMI namespace.
2. Start Pulseboard as above. Sensor readings are detected automatically.

## Run the monitor manually

Open PowerShell in the project folder and run:

```powershell
.\monitor.ps1
```

Then open <http://localhost:8765/> in your browser. If your PowerShell execution policy prevents running the script, you can allow it for the current PowerShell process only:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\monitor.ps1
```

Opening `index.html` directly without the monitor shows the dashboard's preview/offline state; live metrics require the local PowerShell server.

## Access Pulseboard from another device

1. Start Pulseboard on the Windows PC.
2. The monitor window displays both `http://localhost:8765` and its Wi-Fi/LAN address, such as `http://192.168.1.50:8765`.
3. On a phone or Mac on the same network, open that LAN address.
4. Alternatively, open the hosted dashboard and use **Monitor setup** to enter the Windows PC's LAN address.

The hosted dashboard must use a monitor address reachable from the viewing device. If the page is hosted over HTTPS, some browsers may block plain HTTP monitor connections; opening the LAN address directly is the most reliable option on phones and Macs.

## Build the Windows installer

1. Install [Inno Setup 6](https://jrsoftware.org/isinfo.php) on a Windows build machine.
2. Open PowerShell in the project folder and run:

   ```powershell
   .\packaging\build-installer.ps1
   ```

3. Find the generated installer at `dist\Pulseboard-Setup-1.0.0.exe`.

To use a non-default Inno Setup installation path, pass its compiler explicitly:

```powershell
.\packaging\build-installer.ps1 -CompilerPath "C:\Path\To\ISCC.exe"
```

For a new release, update `MyAppVersion` in `packaging\Pulseboard.iss`, build and test the installer on a clean Windows machine, and publish the resulting installer with release notes. The installer is per-user and does not require administrator privileges.

## Privacy

The monitor listens on `localhost` and gathers metrics from the PC where it runs. It does not send those metrics to an external service. The page currently requests its fonts from Google Fonts, which means the browser contacts Google to load them; no performance metrics are sent in that request. Process names and hardware details are served to the local browser, so avoid sharing screenshots or recordings if they reveal information you consider private.

## GitHub Pages

GitHub Pages can serve the static dashboard files, but it cannot run the Windows PowerShell monitor. A Pages deployment therefore shows the offline/preview state rather than live metrics. To see live data, run the project on the Windows PC you want to monitor.

## License

Pulseboard is proprietary. See [LICENSE.txt](LICENSE.txt) for the terms. Do not assume that public visibility of the GitHub repository grants permission to use, modify, or redistribute the source.

## Selling the app

This repository includes an installer and an end-user license, but it does not process payments, enforce paid licenses, or digitally sign the installer. The license is not technically enforced, and a public source repository lets people download the code. If you want to sell a closed-source app, keep the source repository private and distribute only the installer. Before selling downloads, choose a storefront, set refund and support terms, test the full purchase-to-install flow, and consider signing the installer with a Windows code-signing certificate so customers can verify the publisher. Do not advertise the current installer as signed or license-protected.

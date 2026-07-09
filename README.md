# StorageOS — Windows Storage Manager & System Tool

StorageOS is a fast, lightweight, and modern desktop application for Windows that displays real-time storage metrics, scans and cleans disk spaces, and monitors system resources (CPU, RAM, GPU, and Network).

Designed with a premium glassmorphic interface, customizable themes, and official Windows Explorer shell integration.

---

## Key Features

### 📊 Real-Time Monitoring Dashboards
- **Storage Overview**: Visual breakdown of disk capacity, partition mappings, and real-time read/write states.
- **RAM Performance**: Detailed active/available memory stats with an integrated RAM booster that frees up system resources safely.
- **CPU & GPU Monitoring**: Dynamic processor load mapping, core utilization tracking, dedicated/integrated GPU metrics, and driver-level temperature sensors.
- **Network Interface Analysis**: Active bandwidth speed testing, traffic graphs, and gateway latency ping testing.

### 🧹 Disk Cleanup Suite
- **Junk Cleaner**: Scans and safely clears temporary directories, IE/Edge/Chrome browser cache, Windows update leftovers, and the Recycle Bin.
- **Large Files Finder**: Instantly locates files larger than 100 MB across primary user directories using an optimized, parallelized directory scanner that completes searches in milliseconds.

### 📁 Advanced File Explorer
- **Explorer Pane**: Fluid grid/list file navigation supporting quick pins, drive mount lists, shortcuts, and recycle bin deletion.
- **Windows Integration**: Deep-linked Explorer shell context menu. Right-click any directory in Windows and select **"Scan with StorageOS"** to launch the app directly into that folder.

### 🎨 Customizable Aesthetics
- **Themes**: Switch between default light/warm beige and minimalist monochrome layouts.
- **Transparency Settings**: Supports Windows 11 Mica blur ("Glass") and Acrylic deepest blur ("Liquid Glass") modes which organically blend the application window with your desktop wallpaper.

---

## Custom NSIS Installer Features
- **Official Branding**: Professional layout featuring footer labels and clean instructions.
- **Single Instance Mutex Guard**: Automatically checks if StorageOS is already running on the machine before starting the installation to prevent file conflicts.
- **Explorer Shell Registry Hook**: Registers the context menu shortcut automatically on install, and safely cleans all registry entries upon uninstallation.

---

## Getting Started

### Prerequisites
- Node.js (version 16 or higher)
- Windows 10/11 (for transparency features and temperature sensors)

### Installation & Run (Development)
1. Clone this repository:
   ```bash
   git clone https://github.com/SoamyaDevelops/StorageOS.git
   cd storageos-app
   ```
2. Install the dependencies:
   ```bash
   npm install
   ```
3. Launch the application:
   ```bash
   npm start
   ```

### Building the Installer (Production Build)
To compile the official Windows installer:
```bash
npm run build
```
This packages the Electron app and creates the customized NSIS installer executable inside the `dist/` directory.

---

## Tech Stack
- **Core**: Electron, Node.js
- **Metadata APIs**: [systeminformation](https://systeminformation.io/)
- **Frontend**: HTML5, Vanilla CSS3 (custom styles with HSL color tokens)
- **installer Scripting**: NSIS (Nullsoft Scriptable Install System)

---

## License
Distributed under the MIT License. See [LICENSE](LICENSE) for details.

---

## Developer
Developed by **SoamyaDevelops**. Feel free to explore more projects on [GitHub](https://github.com/SoamyaDevelops).

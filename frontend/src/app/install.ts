interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
}

// Browsers offer this once, soon after load, so main.tsx imports this module before the settings page exists.
let offered: InstallPrompt | null = null;
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  offered = event as InstallPrompt;
});

export const canInstall = () => offered !== null;

export async function promptInstall(): Promise<void> {
  await offered?.prompt();
  offered = null;
}

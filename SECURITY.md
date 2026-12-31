# Security

## What PhoneTab does with your files

An APK that you open is read by the page in your browser and handed to the device, which runs in the same tab. It is not uploaded. Installed apps and their data are kept in the storage that the browser gives this site, and "Delete all data of the device" in the settings removes them.

Apps in the device cannot read files of your computer. They run in the browser's sandbox, inside a WebAssembly program.

## What apps can reach

Where the page has a relay, apps can use the internet through it, and can send what you type into them, as on a phone. "Let apps use the network" in the settings turns that off. The relay ([web/relay.ts](web/relay.ts)) refuses pages from other sites, and addresses of the computer and the local network that it runs in unless `RELAY_LAN=1` is set. It sees the names of the servers and, where an app does not encrypt, what is sent.

The location is off until you choose one in the settings, and an app hears it only after you have allowed that in the device. "Where you are" comes from your browser, which asks you as well. An app with a network can send it on.

An app hears the microphone only while it records, after you have allowed it both in the device and in the browser. "Microphone on" beside its name says when.

For web pages inside of apps the local server starts Chrome without a window ([web/browser.ts](web/browser.ts)). Only a page opened on the same computer can ask for that, Chrome gets a folder of its own for each app instead of your profile, and only the commands that the device needs are let through. What remains: an app can visit any public page from your address and run scripts in it, and an app made for that could read what the web pages of another app have stored. Open only apps that you trust.

## Reporting a problem

If you find a way in which the page leaks a file, runs something outside of the tab or misleads a visitor about what happens to their data, please report it privately: [open a security advisory](https://github.com/MohammadMRD/phonetab/security/advisories/new). You will get an answer within a week.

Problems in the device itself, such as an app that escapes its limits inside Android, belong to [Tinydroid](https://github.com/zhinea/tinydroid/blob/main/SECURITY.md).

Only the latest state of `main` is maintained.

# Security

## What PhoneTab does with your files

An APK that you open is read by the page in your browser and handed to the device, which runs in the same tab. It is not uploaded: PhoneTab has no server. Installed apps and their data are kept in the storage that the browser gives this site, and "Delete all data of the device" in the settings removes them.

Apps in the device have no network and cannot read files of your computer. They run in the browser's sandbox, inside a WebAssembly program.

## Reporting a problem

If you find a way in which the page leaks a file, runs something outside of the tab or misleads a visitor about what happens to their data, please report it privately: [open a security advisory](https://github.com/MohammadMRD/phonetab/security/advisories/new). You will get an answer within a week.

Problems in the device itself, such as an app that escapes its limits inside Android, belong to [Tinydroid](https://github.com/zhinea/tinydroid/blob/main/SECURITY.md).

Only the latest state of `main` is maintained.

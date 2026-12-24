# Imagus Reborn

[![Chrome Web Store rating](https://img.shields.io/chrome-web-store/rating/fcjmgeodgobggcppooncdagfkogfffdm?style=for-the-badge&logo=googlechrome)](https://chromewebstore.google.com/detail/imagus-reborn/fcjmgeodgobggcppooncdagfkogfffdm)
![Chrome Web Store Users](https://img.shields.io/chrome-web-store/users/fcjmgeodgobggcppooncdagfkogfffdm?style=for-the-badge&logo=googlechrome)
[![Firefox Add-ons rating](https://img.shields.io/amo/rating/imagus-reborn?style=for-the-badge&logo=firefoxbrowser)](https://addons.mozilla.org/en-US/firefox/addon/imagus-reborn/)
![Chrome Web Store Users](https://img.shields.io/amo/users/imagus-reborn?style=for-the-badge&logo=firefoxbrowser)



Imagus Reborn is a browser extension that enlarges thumbnails and displays images or videos from links when you hover over them.

It is a maintained continuation of the original [Imagus](https://addons.mozilla.org/en-US/firefox/addon/imagus/) extension, with new features, updated site rules and additional improvements.

## Features

- Preview images and videos by hovering over thumbnails or links
- Support for thousands of websites through the built-in Sieve rules
- Configurable grants to allow or block the extension on selected sites
- Customizable zoom, popup behavior, shortcuts, and download actions
- Full-screen and video playback controls
- Import and export of extension settings
- Chromium and Firefox support

## Installation

| Browser | Store |
| --- | --- |
| Google Chrome and Chromium-based browsers | [Chrome Web Store](https://chromewebstore.google.com/detail/imagus-reborn/fcjmgeodgobggcppooncdagfkogfffdm) |
| Mozilla Firefox | [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/imagus-reborn/) |

After installing in Chrome or another Chromium-based browser, open the extension details and enable **Allow User Scripts** if that option is available.

## Help and support

- [Community support](https://www.reddit.com/r/Imagus)
- [Report issues](https://github.com/hababr/Imagus-Reborn/issues)

## Development

Install dependencies:

```sh
npm install
```

Run the test suite:

```sh
npm test
```

Create Chrome and Firefox packages:

```sh
npm run build
```

The build script writes browser-specific directories and ZIP archives to `build/`.

## Credits

Imagus Reborn is based on the original Imagus extension by Deathamns. The project source is available in this repository.

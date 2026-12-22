# SecurePass

A local password vault for Windows. Your passwords stay on your own computer, encrypted. Nothing is sent to a server.

## What it does

- Stores logins and custom fields in an encrypted vault
- Built-in TOTP authenticator (RFC 6238), with offline QR import
- Password strength check and generator
- Open & Fill login browser, auto-lock and clipboard clearing

Encryption is AES-256-GCM with PBKDF2-HMAC-SHA256 (600,000 rounds). Keep a backup of your vault. If you forget the master password, the data cannot be recovered.

## Run it

Download from [Releases](https://github.com/amshivang/securepass/releases), or run from source with Node.js 22+:

```sh
git clone https://github.com/amshivang/securepass.git
cd securepass
npm install
npm start
```

Built with Electron and vanilla JavaScript.

## License

[MIT](LICENSE)

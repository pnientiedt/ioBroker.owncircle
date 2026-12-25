import { createCipheriv, randomBytes } from "node:crypto";
import { ADAPTER_KEY as KEY } from "./key";

export const SERVER_URL = "https://owncircle.example.com";

/** Fixed example with invented values, the app is tested against the same one */
export const VECTOR = {
	k: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
	nonceHex: "a0a1a2a3a4a5a6a7a8a9aaab",
	plaintext: `{"serverUrl":"${SERVER_URL}","key":"${KEY}"}`,
	body:
		"oKGio6SlpqeoqaqrnToPSDe9Z803F-vxPVioqgTcKiq9mC0b8m1P9BzHEC-3DiaS3042EzzzaeolWOicPjl8ag2zeyFxbzltkEWzh4yF5A1TwYGGq9" +
		"LPKL_-_Ir9O5uU9fGpSt5FDqqBqn2kv7QbmzOev6uu6zZgtbjdGBRgUZ7uBasMH__ulIRlwn31IYBP43KwJwd7gwdjlMbTmJzpc5NdZ8Flecg",
};

/** What the app does with the values it hands over */
export function seal(k: string, plaintext: string, aad = "owncircle-pair-v1"): string {
	const nonce = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", Buffer.from(k, "base64url"), nonce);
	cipher.setAAD(Buffer.from(aad));
	const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
	return Buffer.concat([nonce, encrypted, cipher.getAuthTag()]).toString("base64url");
}

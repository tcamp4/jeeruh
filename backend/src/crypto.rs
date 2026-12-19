use crate::*;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, Tag, aead::AeadInPlace};
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use rand::{RngCore, rngs::OsRng};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
pub fn random<const N: usize>() -> [u8; N] {
    let mut buf = [0; N];
    OsRng.fill_bytes(&mut buf);
    buf
}
pub fn token() -> String {
    hex::encode(random::<32>())
}
pub fn hash(t: &str) -> String {
    hex::encode(Sha256::digest(t))
}
pub fn equal(a: &str, b: &str) -> bool {
    bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}
pub fn sign(key: &[u8], text: &str) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("HMAC key");
    mac.update(text.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}
pub fn password(p: &str, salt: &str) -> Result<String> {
    let mut out = [0; 64];
    let params =
        scrypt::Params::new(15, 8, 1, 64).map_err(|_| anyhow::anyhow!("scrypt parameters"))?;
    scrypt::scrypt(p.as_bytes(), salt.as_bytes(), &params, &mut out)
        .map_err(|_| anyhow::anyhow!("scrypt failed"))?;
    Ok(format!("{salt}:{}", hex::encode(out)))
}
pub fn totp(secret: &str, counter: i64) -> Result<String> {
    let decoded = data_encoding::BASE32_NOPAD.decode(secret.as_bytes())?;
    let mut mac = <Hmac<sha1::Sha1> as Mac>::new_from_slice(&decoded)?;
    mac.update(&counter.to_be_bytes());
    let data = mac.finalize().into_bytes();
    let start = (data[19] & 15) as usize;
    let val = u32::from_be_bytes(data[start..start + 4].try_into()?) & 0x7fffffff;
    Ok(format!("{:06}", val % 1_000_000))
}
// Keep the original AES-GCM envelope: 12-byte nonce, 16-byte tag, ciphertext.
// The historical context strings are part of the on-disk format.
pub struct Vault(pub Option<[u8; 32]>);
impl Vault {
    pub fn identifier(&self, t: &str) -> String {
        self.0
            .as_ref()
            .map(|k| sign(k, &format!("identifier:{t}")))
            .unwrap_or_else(|| t.into())
    }
    pub fn seal(&self, buf: &[u8], scope: &str) -> Result<Vec<u8>> {
        let Some(key) = &self.0 else {
            return Ok(buf.to_vec());
        };
        let nonce = random::<12>();
        let mut out = Vec::with_capacity(28 + buf.len());
        out.extend_from_slice(&nonce);
        out.resize(28, 0);
        out.extend_from_slice(buf);
        let tag = Aes256Gcm::new(key.into())
            .encrypt_in_place_detached(
                Nonce::from_slice(&nonce),
                format!("vira:v1:{scope}").as_bytes(),
                &mut out[28..],
            )
            .map_err(|_| anyhow::anyhow!("encryption failed"))?;
        out[12..28].copy_from_slice(&tag);
        Ok(out)
    }
    pub fn open(&self, buf: &[u8], scope: &str) -> Result<Vec<u8>> {
        let Some(key) = &self.0 else {
            return Ok(buf.to_vec());
        };
        anyhow::ensure!(buf.len() >= 28, "Invalid envelope");
        let mut out = buf[28..].to_vec();
        Aes256Gcm::new(key.into())
            .decrypt_in_place_detached(
                Nonce::from_slice(&buf[..12]),
                format!("vira:v1:{scope}").as_bytes(),
                &mut out,
                Tag::from_slice(&buf[12..28]),
            )
            .map_err(|_| anyhow::anyhow!("decryption failed"))?;
        Ok(out)
    }
    pub fn encrypt(&self, t: String, scope: &str) -> Result<String> {
        if self.0.is_some() {
            Ok(STANDARD.encode(self.seal(t.as_bytes(), scope)?))
        } else {
            Ok(t)
        }
    }
    pub fn decrypt(&self, t: &str, scope: &str) -> Result<String> {
        if self.0.is_some() {
            Ok(String::from_utf8(self.open(&STANDARD.decode(t)?, scope)?)?)
        } else {
            Ok(t.to_owned())
        }
    }
}

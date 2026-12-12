use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn encrypt_vm_payload(
    raw_bytes: &[u8],
    sbox: &[u8],
    master_key: u32,
    lcg_a: u32,
    lcg_c: u32,
    stream_mul: u32,
    feistel_key1: u32,
    feistel_key2: u32,
    chk_init: u32,
    chk_prime: u32,
) -> Vec<u8> {
    let n = raw_bytes.len();
    let mut checksum = chk_init & 0xFFFFF;
    for &b in raw_bytes {
        checksum = (checksum ^ (b as u32)) & 0xFFFFF;
        checksum = checksum.wrapping_mul(chk_prime) & 0xFFFFF;
    }

    let mut enc = Vec::with_capacity(n + 4);
    let mut ks = master_key & 0xFFFFF;
    for (i, &b) in raw_bytes.iter().enumerate() {
        ks = (ks.wrapping_mul(lcg_a).wrapping_add(lcg_c)) & 0xFFFFF;
        let mask = (((ks >> 12) ^ ((i as u32).wrapping_mul(stream_mul))) & 0xFF) as u8;
        let sub = sbox.get((b ^ mask) as usize).copied().unwrap_or(b ^ mask);
        enc.push(sub);
    }

    if n > 1 {
        for i in 1..n {
            let add = enc[i - 1].wrapping_add((feistel_key1 & 0xFF) as u8);
            enc[i] ^= add;
        }
        for i in (0..n - 1).rev() {
            let add = enc[i + 1].wrapping_add((feistel_key2 & 0xFF) as u8);
            enc[i] ^= add;
        }
    }

    enc.extend_from_slice(&checksum.to_le_bytes());
    enc
}

#[wasm_bindgen]
pub fn apply_v8_crypto_layers(
    input: &[u8],
    fb_mul: u32,
    fb_add: u32,
    perm_a: u32,
    perm_b: u32,
) -> Vec<u8> {
    let n = input.len();
    if n == 0 {
        return Vec::new();
    }
    let mut buf = input.to_vec();
    // Round 4: Rolling non-linear byte feedback
    for i in 1..n {
        let fb = ((buf[i - 1] as u32).wrapping_mul(fb_mul).wrapping_add(fb_add) & 0xFF) as u8;
        buf[i] ^= fb;
    }
    // Round 5: Affine bijective byte-position permutation
    let mut out = vec![0u8; n];
    let pa = (perm_a as usize) % n;
    let pb = (perm_b as usize) % n;
    for i in 0..n {
        let dst = (i.wrapping_mul(pa).wrapping_add(pb)) % n;
        out[dst] = buf[i];
    }
    out
}

#[wasm_bindgen]
pub fn base64_encode_custom(bytes: &[u8], alpha: &[u8]) -> String {
    if alpha.len() < 64 {
        return String::new();
    }
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    let mut i = 0;
    while i < bytes.len() {
        let b0 = bytes[i] as u32;
        let b1 = if i + 1 < bytes.len() { bytes[i + 1] as u32 } else { 0 };
        let b2 = if i + 2 < bytes.len() { bytes[i + 2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;

        out.push(alpha[((n >> 18) & 63) as usize] as char);
        out.push(alpha[((n >> 12) & 63) as usize] as char);
        out.push(alpha[((n >> 6) & 63) as usize] as char);
        out.push(alpha[(n & 63) as usize] as char);
        i += 3;
    }
    out
}

#[wasm_bindgen]
pub fn compute_vm_hash(material: &[u8], init: u32, prime: u32) -> u32 {
    let mut h = init & 0xFFFFF;
    for &b in material {
        h = (h ^ (b as u32)) & 0xFFFFF;
        h = h.wrapping_mul(prime) & 0xFFFFF;
    }
    h
}

#[wasm_bindgen]
pub fn encode_proto_instructions(
    raw_ops: &[u8],
    raw_a: &[u32],
    raw_b: &[u32],
    raw_c: &[u32],
    op_salt1: u32,
    op_salt2: u32,
    proto_op_salt: u32,
    a_salt1: u32,
    a_salt2: u32,
    b_salt1: u32,
    b_salt2: u32,
    c_salt1: u32,
    c_salt2: u32,
) -> Vec<u8> {
    let count = raw_ops.len();
    let mut out = Vec::with_capacity(count * 13);
    for idx in 0..count {
        let pc1 = (idx as u32) + 1;
        let mask = (pc1.wrapping_mul(op_salt1).wrapping_add(op_salt2).wrapping_add(proto_op_salt)) & 0xFF;
        let masked_op = raw_ops[idx] ^ (mask as u8);
        let enc_a = raw_a[idx].wrapping_add(pc1.wrapping_mul(a_salt1).wrapping_add(a_salt2));
        let enc_b = raw_b[idx].wrapping_add(pc1.wrapping_mul(b_salt1).wrapping_add(b_salt2));
        let enc_c = raw_c[idx].wrapping_add(pc1.wrapping_mul(c_salt1).wrapping_add(c_salt2));

        out.push(masked_op);
        out.extend_from_slice(&enc_a.to_le_bytes());
        out.extend_from_slice(&enc_b.to_le_bytes());
        out.extend_from_slice(&enc_c.to_le_bytes());
    }
    out
}

#[wasm_bindgen]
pub fn encode_proto_instructions_v8(
    raw_ops: &[u8],
    raw_a: &[u32],
    raw_b: &[u32],
    raw_c: &[u32],
    op_salt1: u32,
    op_quad_salt: u32,
    op_salt2: u32,
    proto_op_salt: u32,
    a_salt1: u32,
    a_quad_salt: u32,
    a_salt2: u32,
    b_salt1: u32,
    b_salt2: u32,
    c_salt1: u32,
    c_salt2: u32,
) -> Vec<u8> {
    let count = raw_ops.len();
    let mut out = Vec::with_capacity(count * 13);
    for idx in 0..count {
        let pc1 = (idx as u32) + 1;
        let pc_mod = pc1 % 251;
        let pc_sq = pc_mod.wrapping_mul(pc_mod);
        let mask = (pc1
            .wrapping_mul(op_salt1)
            .wrapping_add(pc_sq.wrapping_mul(op_quad_salt))
            .wrapping_add(op_salt2)
            .wrapping_add(proto_op_salt))
            & 0xFF;
        let masked_op = raw_ops[idx] ^ (mask as u8);
        let enc_a = raw_a[idx].wrapping_add(
            pc1.wrapping_mul(a_salt1)
                .wrapping_add(pc_sq.wrapping_mul(a_quad_salt))
                .wrapping_add(a_salt2),
        );
        let enc_b = raw_b[idx].wrapping_add(pc1.wrapping_mul(b_salt1).wrapping_add(b_salt2));
        let enc_c = raw_c[idx].wrapping_add(pc1.wrapping_mul(c_salt1).wrapping_add(c_salt2));

        out.push(masked_op);
        out.extend_from_slice(&enc_a.to_le_bytes());
        out.extend_from_slice(&enc_b.to_le_bytes());
        out.extend_from_slice(&enc_c.to_le_bytes());
    }
    out
}

#[wasm_bindgen]
pub fn encode_proto_instructions_v9(
    raw_ops: &[u8],
    raw_a: &[u32],
    raw_b: &[u32],
    raw_c: &[u32],
    roll_arr: &[u8],
    op_salt1: u32,
    op_quad_salt: u32,
    op_salt2: u32,
    proto_op_salt: u32,
    a_salt1: u32,
    a_quad_salt: u32,
    a_salt2: u32,
    b_salt1: u32,
    b_salt2: u32,
    c_salt1: u32,
    c_salt2: u32,
) -> Vec<u8> {
    let n = raw_ops.len();
    let mut out = Vec::with_capacity(n * 13);
    for idx in 0..n {
        let pc1 = (idx + 1) as u32;
        let pc_mod = pc1 % 251;
        let pc_sq = pc_mod.wrapping_mul(pc_mod);
        let r_val = if idx < roll_arr.len() { roll_arr[idx] as u32 } else { 0 };
        let mask = (pc1.wrapping_mul(op_salt1)
            .wrapping_add(pc_sq.wrapping_mul(op_quad_salt))
            .wrapping_add(op_salt2)
            .wrapping_add(proto_op_salt)
            .wrapping_add(r_val))
            & 0xFF;
        let masked_op = raw_ops[idx] ^ (mask as u8);
        let enc_a = raw_a[idx].wrapping_add(
            pc1.wrapping_mul(a_salt1)
                .wrapping_add(pc_sq.wrapping_mul(a_quad_salt))
                .wrapping_add(a_salt2),
        );
        let enc_b = raw_b[idx].wrapping_add(pc1.wrapping_mul(b_salt1).wrapping_add(b_salt2));
        let enc_c = raw_c[idx].wrapping_add(pc1.wrapping_mul(c_salt1).wrapping_add(c_salt2));

        out.push(masked_op);
        out.extend_from_slice(&enc_a.to_le_bytes());
        out.extend_from_slice(&enc_b.to_le_bytes());
        out.extend_from_slice(&enc_c.to_le_bytes());
    }
    out
}


#[wasm_bindgen]
pub fn encode_proto_instructions_v10(
    raw_ops: &[u8],
    raw_a: &[u32],
    raw_b: &[u32],
    raw_c: &[u32],
    roll_arr: &[u8],
    op_salt1: u32,
    op_quad_salt: u32,
    op_salt2: u32,
    proto_op_salt: u32,
    a_salt1: u32,
    a_quad_salt: u32,
    a_salt2: u32,
    a_roll_mul: u32,
    b_salt1: u32,
    b_quad_salt: u32,
    b_salt2: u32,
    b_roll_mul: u32,
    c_salt1: u32,
    c_quad_salt: u32,
    c_salt2: u32,
    c_roll_mul: u32,
) -> Vec<u8> {
    let n = raw_ops.len();
    let mut out = Vec::with_capacity(n * 13);
    for idx in 0..n {
        let pc1 = (idx + 1) as u32;
        let pc_mod = pc1 % 251;
        let pc_sq = pc_mod.wrapping_mul(pc_mod);
        let r_val = if idx < roll_arr.len() { roll_arr[idx] as u32 } else { 0 };
        let mask = (pc1.wrapping_mul(op_salt1)
            .wrapping_add(pc_sq.wrapping_mul(op_quad_salt))
            .wrapping_add(op_salt2)
            .wrapping_add(proto_op_salt)
            .wrapping_add(r_val))
            & 0xFF;
        let masked_op = raw_ops[idx] ^ (mask as u8);
        let enc_a = raw_a[idx].wrapping_add(
            pc1.wrapping_mul(a_salt1)
                .wrapping_add(pc_sq.wrapping_mul(a_quad_salt))
                .wrapping_add(a_salt2)
                .wrapping_add(r_val.wrapping_mul(a_roll_mul)),
        );
        let enc_b = raw_b[idx].wrapping_add(
            pc1.wrapping_mul(b_salt1)
                .wrapping_add(pc_sq.wrapping_mul(b_quad_salt))
                .wrapping_add(b_salt2)
                .wrapping_add(r_val.wrapping_mul(b_roll_mul)),
        );
        let enc_c = raw_c[idx].wrapping_add(
            pc1.wrapping_mul(c_salt1)
                .wrapping_add(pc_sq.wrapping_mul(c_quad_salt))
                .wrapping_add(c_salt2)
                .wrapping_add(r_val.wrapping_mul(c_roll_mul)),
        );

        out.push(masked_op);
        out.extend_from_slice(&enc_a.to_le_bytes());
        out.extend_from_slice(&enc_b.to_le_bytes());
        out.extend_from_slice(&enc_c.to_le_bytes());
    }
    out
}

#[wasm_bindgen]
pub fn shuffle_u8_array(input: &[u8], seed: u32) -> Vec<u8> {
    let mut arr = input.to_vec();
    let mut s = if seed == 0 { 0x9E3779B9 } else { seed };
    let mut i = arr.len();
    while i > 1 {
        i -= 1;
        s ^= s << 13;
        s ^= s >> 17;
        s ^= s << 5;
        let j = (s as usize) % (i + 1);
        arr.swap(i, j);
    }
    arr
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_encrypt_and_checksum() {
        let sbox: Vec<u8> = (0u8..=255u8).collect();
        let data = vec![10, 20, 30, 40, 50];
        let res = encrypt_vm_payload(&data, &sbox, 12345, 401, 2001, 7, 19, 23, 55555, 307);
        assert_eq!(res.len(), data.len() + 4);
    }

    #[test]
    fn test_v8_crypto_layers_roundtrip() {
        let data = vec![11u8, 22, 33, 44, 55, 66, 77];
        let n = data.len();
        let fb_mul = 13u32;
        let fb_add = 29u32;
        let perm_a = 3u32; // gcd(3, 7) == 1
        let perm_b = 2u32;
        let enc = apply_v8_crypto_layers(&data, fb_mul, fb_add, perm_a, perm_b);
        assert_eq!(enc.len(), n);
        // Un-permute
        let mut unperm = vec![0u8; n];
        for i in 0..n {
            unperm[i] = enc[(i * (perm_a as usize) + (perm_b as usize)) % n];
        }
        // Reverse rolling feedback
        for i in (1..n).rev() {
            let fb = ((unperm[i - 1] as u32).wrapping_mul(fb_mul).wrapping_add(fb_add) & 0xFF) as u8;
            unperm[i] ^= fb;
        }
        assert_eq!(unperm, data);
    }

    #[test]
    fn test_base64_custom() {
        let alpha = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_~";
        let encoded = base64_encode_custom(b"abc", alpha);
        assert_eq!(encoded.len(), 4);
    }

    #[test]
    fn test_vm_hash_and_encode_instructions() {
        let h = compute_vm_hash(b"hello_vm", 123456, 311);
        assert!(h <= 0xFFFFF);
        let enc = encode_proto_instructions(
            &[1, 2],
            &[10, 20],
            &[30, 40],
            &[50, 60],
            7, 13, 29, 11, 1000, 13, 2000, 17, 3000,
        );
        assert_eq!(enc.len(), 26);
        let enc_v8 = encode_proto_instructions_v8(
            &[1, 2],
            &[10, 20],
            &[30, 40],
            &[50, 60],
            7, 5, 13, 29, 11, 3, 1000, 13, 2000, 17, 3000,
        );
        assert_eq!(enc_v8.len(), 26);
        let enc_v9 = encode_proto_instructions_v9(
            &[1, 2],
            &[10, 20],
            &[30, 40],
            &[50, 60],
            &[77, 133],
            7, 5, 13, 29, 11, 3, 1000, 13, 2000, 17, 3000,
        );
        assert_eq!(enc_v9.len(), 26);
    }
}

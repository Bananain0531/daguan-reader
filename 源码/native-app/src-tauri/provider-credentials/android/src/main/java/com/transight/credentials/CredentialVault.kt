package com.transight.credentials

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** The only persisted payload is authenticated ciphertext in Android's no-backup directory. */
internal class CredentialVault(context: Context, private val suffix: String = "deepseek-v1") {
    private val alias = context.packageName + ".transight.credentials." + suffix
    private val aad = alias.toByteArray(Charsets.UTF_8)
    private val directory = requireNotNull(context.noBackupFilesDir).also {
        if (!it.isDirectory) throw IOException("Credential unavailable")
    }
    internal val file = File(directory, "transight-credential-$suffix.bin")
    private val atomic = AtomicFile(file)
    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun encryptionKey(): SecretKey {
        (store().getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build())
        }.generateKey()
    }

    fun save(bytes: ByteArray) {
        require(bytes.isNotEmpty() && bytes.size <= 512 && bytes.all { it.toInt() in 33..126 })
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        // Keystore creates a fresh random IV for every save; callers cannot choose it.
        cipher.init(Cipher.ENCRYPT_MODE, encryptionKey())
        cipher.updateAAD(aad)
        val encrypted = cipher.doFinal(bytes)
        require(cipher.iv.size == IV_SIZE)
        val output = atomic.startWrite()
        try {
            output.write(VERSION)
            output.write(cipher.iv)
            output.write(encrypted)
            atomic.finishWrite(output)
        } catch (failure: Exception) {
            atomic.failWrite(output)
            throw failure
        }
    }

    fun read(): ByteArray? {
        val input = try { atomic.openRead() } catch (failure: FileNotFoundException) {
            if (!file.exists() && !File(file.path + ".bak").exists()) return null
            throw failure
        }
        val encoded = input.use {
            val bounded = ByteArray(MAX_BLOB + 1)
            var size = 0
            while (size < bounded.size) {
                val count = it.read(bounded, size, bounded.size - size)
                if (count < 0) break
                size += count
            }
            require(size in (1 + IV_SIZE + TAG_SIZE + 1)..MAX_BLOB)
            bounded.copyOf(size)
        }
        require(encoded[0].toInt() == VERSION)
        val secret = store().getKey(alias, null) as? SecretKey ?: throw IOException("Credential unavailable")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secret, GCMParameterSpec(128, encoded.copyOfRange(1, 1 + IV_SIZE)))
        cipher.updateAAD(aad)
        val plain = cipher.doFinal(encoded, 1 + IV_SIZE, encoded.size - 1 - IV_SIZE)
        if (plain.isEmpty() || plain.size > 512 || !plain.all { it.toInt() in 33..126 }) {
            plain.fill(0)
            throw IOException("Credential unavailable")
        }
        return plain
    }

    fun remove() {
        atomic.delete()
        if (file.exists() || File(file.path + ".bak").exists() || File(file.path + ".new").exists()) {
            throw IOException("Credential unavailable")
        }
        store().deleteEntry(alias)
    }

    private companion object {
        const val VERSION = 1
        const val IV_SIZE = 12
        const val TAG_SIZE = 16
        const val MAX_BLOB = 1 + IV_SIZE + TAG_SIZE + 512
    }
}

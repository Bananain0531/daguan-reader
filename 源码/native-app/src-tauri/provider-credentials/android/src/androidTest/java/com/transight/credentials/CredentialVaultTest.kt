package com.transight.credentials

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CredentialVaultTest {
    @Test
    fun keystoreRoundTripTamperAndRemovalStayInNoBackupStorage() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val vault = CredentialVault(context, "synthetic-test-${System.nanoTime()}")
        val secret = "synthetic-not-a-provider-key".toByteArray()
        try {
            assertNull(vault.read())
            vault.save(secret)
            assertArrayEquals(secret, vault.read())
            assertEquals(context.noBackupFilesDir.canonicalFile, vault.file.parentFile?.canonicalFile)
            val first = vault.file.readBytes()
            assertFalse(String(first, Charsets.ISO_8859_1).contains(String(secret)))
            vault.save(secret)
            assertFalse(first.contentEquals(vault.file.readBytes()))
            try { vault.save("invalid\nheader".toByteArray()); fail("Invalid key accepted") }
            catch (_: IllegalArgumentException) { }
            assertArrayEquals(secret, vault.read())
            val corrupt = vault.file.readBytes()
            corrupt[corrupt.lastIndex] = (corrupt.last().toInt() xor 1).toByte()
            vault.file.writeBytes(corrupt)
            try { vault.read(); fail("Tampered ciphertext accepted") }
            catch (_: javax.crypto.AEADBadTagException) { }
            vault.remove()
            assertNull(vault.read())
            vault.remove()
        } finally { secret.fill(0); vault.remove() }
    }
}

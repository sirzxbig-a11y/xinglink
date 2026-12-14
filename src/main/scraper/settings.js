/**
 * 账号密码的本地存储。
 * 账号明文存储；密码用 Electron safeStorage（系统钥匙串）加密后再存。
 * 若当前环境不支持 safeStorage，则降级为 base64（仅作占位，实际开发请开启系统钥匙串）。
 */
import { safeStorage } from 'electron'
import { getSetting, setSetting } from '../db/index.js'

const ACCOUNT_KEY = 'aitung_account'
const PASSWORD_KEY = 'aitung_password'

/** 保存账号密码 */
export function saveCredentials(account, password) {
  setSetting(ACCOUNT_KEY, account ?? '')

  if (!password) {
    setSetting(PASSWORD_KEY, '')
    return
  }

  if (safeStorage.isEncryptionAvailable()) {
    const enc = safeStorage.encryptString(password).toString('base64')
    setSetting(PASSWORD_KEY, `enc:${enc}`)
  } else {
    // 降级：base64 只是“编码”不是“加密”，生产环境应确保 safeStorage 可用
    const plain = Buffer.from(password, 'utf8').toString('base64')
    setSetting(PASSWORD_KEY, `plain:${plain}`)
  }
}

/** 读取账号密码（密码解密后返回） */
export function getCredentials() {
  const account = getSetting(ACCOUNT_KEY) ?? ''
  const stored = getSetting(PASSWORD_KEY) ?? ''
  let password = ''

  if (stored.startsWith('enc:')) {
    if (safeStorage.isEncryptionAvailable()) {
      password = safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'))
    }
  } else if (stored.startsWith('plain:')) {
    password = Buffer.from(stored.slice(6), 'base64').toString('utf8')
  }

  return { account, password }
}

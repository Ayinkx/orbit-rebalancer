import { Bot } from 'node-telegram-bot-api'
import { logger } from '../utils/logger.js'
import { autoRebalancer } from '../services/runtimeServices.js'
import { handleStatusCommand, LINK_INSTRUCTIONS } from './telegramCommands.js'
import { linkChat, unlinkChat } from './telegramLink.js'

const WELCOME_TEXT = [
  'Welcome to Orbit Rebalancer Bot',
  '',
  'Available commands:',
  '/link <address> - Link this chat to your account',
  '/status - Your portfolio status',
  '/unlink - Unlink this chat',
  '/pause - Pause rebalancing (operators)',
  '/resume - Resume rebalancing (operators)',
].join('\n')

/**
 * Pausing and resuming affect every portfolio, so only the chats listed in
 * `TELEGRAM_ADMIN_CHAT_IDS` (comma-separated) may do it.
 */
export function isOperatorChat(chatId: string): boolean {
  return (process.env.TELEGRAM_ADMIN_CHAT_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .includes(chatId)
}

/** Registers the commands. Separate from `startBot` so tests can feed it updates. */
export function createBot(token: string, options?: ConstructorParameters<typeof Bot>[1]): Bot {
  const bot = new Bot(token, options)

  // /status reports on the chat's *linked* user rather than the whole system.
  // An unlinked chat gets linking instructions instead of a bare error (#1396).
  bot.command('status', async (ctx) => {
    if (!ctx.chat) return
    const reply = await handleStatusCommand({ chat: { id: ctx.chat.id } })
    await ctx.reply(reply.text, reply.parseMode ? { parse_mode: reply.parseMode } : undefined)
  })

  bot.command('link', async (ctx) => {
    if (!ctx.chat) return
    const address = typeof ctx.match === 'string' ? ctx.match.trim() : ''
    if (!address) {
      await ctx.reply(LINK_INSTRUCTIONS, { parse_mode: 'Markdown' })
      return
    }
    linkChat(String(ctx.chat.id), address)
    await ctx.reply(`This chat is now linked to ${address}. Send /status to see your portfolios.`)
  })

  bot.command('unlink', async (ctx) => {
    if (!ctx.chat) return
    const had = unlinkChat(String(ctx.chat.id))
    await ctx.reply(had ? 'This chat is no longer linked.' : 'This chat was not linked.')
  })

  bot.command('pause', async (ctx) => {
    if (!ctx.chat || !isOperatorChat(String(ctx.chat.id))) {
      await ctx.reply('Unauthorized')
      return
    }
    autoRebalancer.stop()
    await ctx.reply('Rebalancing paused')
  })

  bot.command('resume', async (ctx) => {
    if (!ctx.chat || !isOperatorChat(String(ctx.chat.id))) {
      await ctx.reply('Unauthorized')
      return
    }
    await autoRebalancer.start()
    await ctx.reply('Rebalancing resumed')
  })

  bot.command('start', async (ctx) => {
    await ctx.reply(WELCOME_TEXT)
  })

  bot.catch(async (err, ctx) => {
    logger.error('[TELEGRAM] Command failed', {
      error: err instanceof Error ? err.message : String(err),
    })
    try {
      await ctx.reply('Something went wrong. Please try again later.')
    } catch {
      // The reply itself failed; the error above is already logged.
    }
  })

  return bot
}

export function startBot(): Bot | null {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) {
    logger.warn('TELEGRAM_BOT_TOKEN not set, telegram bot not started')
    return null
  }

  const bot = createBot(token)
  void bot.startPolling().catch((err: unknown) => {
    logger.error('[TELEGRAM] Polling stopped', {
      error: err instanceof Error ? err.message : String(err),
    })
  })
  logger.info('Telegram bot started in polling mode')
  return bot
}

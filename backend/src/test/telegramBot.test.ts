import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), links: new Map<string, string>() }))

vi.mock('../services/runtimeServices.js', () => ({ autoRebalancer: { start: mocks.start, stop: mocks.stop } }))
vi.mock('../notifications/telegramCommands.js', () => ({
    LINK_INSTRUCTIONS: 'Send /link <address>',
    handleStatusCommand: vi.fn(async ({ chat }: { chat: { id: number } }) => ({ text: `status for ${chat.id}` })),
}))
vi.mock('../notifications/telegramLink.js', () => ({
    linkChat: (chatId: string, address: string) => { mocks.links.set(chatId, address) },
    unlinkChat: (chatId: string) => mocks.links.delete(chatId),
}))
vi.mock('../utils/logger.js', () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { createBot, startBot } from '../notifications/telegramBot.js'

const OPERATOR_CHAT = 111
const OTHER_CHAT = 222

/** Feeds one message to the bot and returns the texts it tried to send back. */
async function send(text: string, chatId = OTHER_CHAT): Promise<string[]> {
    const replies: string[] = []
    const fakeFetch = vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
        replies.push(new URLSearchParams(String(init?.body)).get('text') ?? '')
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        })
    })
    const bot = createBot('123:test-token', { fetch: fakeFetch as unknown as typeof fetch })
    await bot.handleUpdate({
        update_id: 1,
        message: { message_id: 1, date: 0, chat: { id: chatId, type: 'private', first_name: 'Test' }, text },
    } as Parameters<typeof bot.handleUpdate>[0])
    return replies
}

describe('telegram bot', () => {
    beforeEach(() => {
        mocks.start.mockReset().mockResolvedValue(undefined)
        mocks.stop.mockReset()
        mocks.links.clear()
        vi.stubEnv('TELEGRAM_ADMIN_CHAT_IDS', ` ${OPERATOR_CHAT} , 333`)
    })
    afterEach(() => { vi.unstubAllEnvs() })

    it('answers /status for the requesting chat', async () => {
        expect(await send('/status')).toEqual([`status for ${OTHER_CHAT}`])
    })

    it('links and unlinks a chat', async () => {
        await send('/link GABC')
        expect(mocks.links.get(String(OTHER_CHAT))).toBe('GABC')
        await send('/unlink')
        expect(mocks.links.has(String(OTHER_CHAT))).toBe(false)
    })

    it('explains how to link when no address is given', async () => {
        expect(await send('/link')).toEqual(['Send /link <address>'])
    })

    it('lets an operator chat pause and resume', async () => {
        await send('/pause', OPERATOR_CHAT)
        await send('/resume', OPERATOR_CHAT)
        expect(mocks.stop).toHaveBeenCalledOnce()
        expect(mocks.start).toHaveBeenCalledOnce()
    })

    it('refuses pause and resume from any other chat, linked or not', async () => {
        await send('/link GABC')
        expect(await send('/pause')).toEqual(['Unauthorized'])
        expect(await send('/resume')).toEqual(['Unauthorized'])
        expect(mocks.stop).not.toHaveBeenCalled()
        expect(mocks.start).not.toHaveBeenCalled()
    })

    it('has no operators unless they are configured', async () => {
        vi.stubEnv('TELEGRAM_ADMIN_CHAT_IDS', '')
        expect(await send('/pause', OPERATOR_CHAT)).toEqual(['Unauthorized'])
    })

    it('tells the chat when a command fails', async () => {
        mocks.start.mockRejectedValueOnce(new Error('queue offline'))
        expect(await send('/resume', OPERATOR_CHAT)).toEqual(['Something went wrong. Please try again later.'])
    })

    it('does not start without a token', () => {
        vi.stubEnv('TELEGRAM_BOT_TOKEN', '')
        expect(startBot()).toBeNull()
    })
})

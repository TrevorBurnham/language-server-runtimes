import {
    DidChangeTextDocumentParams,
    DidCloseTextDocumentParams,
    DidOpenTextDocumentParams,
    DidSaveTextDocumentParams,
    WillSaveTextDocumentParams,
    NotificationHandler,
    RequestHandler,
    TextEdit,
} from '../../../protocol'
import { TextDocumentConnection } from 'vscode-languageserver/lib/common/textDocuments'

interface MulticastEventTarget<T> {
    subscribe(handler: (data: T) => void): { dispose(): void }
}

function createMulticastEvent<T>(): {
    target: MulticastEventTarget<T>
    emit: (data: T) => void
} {
    const handlers = new Set<(data: T) => void>()

    return {
        target: {
            subscribe: (handler: (data: T) => void) => {
                handlers.add(handler)
                return { dispose: () => handlers.delete(handler) }
            },
        },
        emit: (data: T) => handlers.forEach(handler => handler(data)),
    }
}

// Filter out only the handlers that return void to avoid the request/response format,
// which would not support multiple handlers since it requires disambiguating the handler
// responsible for responding.
type TextDocumentNotifications = {
    [key in keyof TextDocumentConnection]: ReturnType<Parameters<TextDocumentConnection[key]>[0]> extends void
        ? key
        : never
}[keyof TextDocumentConnection]

type TextDocumentObservable = {
    [key in TextDocumentNotifications]: MulticastEventTarget<Parameters<Parameters<TextDocumentConnection[key]>[0]>[0]>
}

/**
 * Wrap a standard LSP {TextDocumentConnection}, that only supports a single callback for each operation,
 * with multicast events for each operation.
 *
 * This is useful for integrating mutliple Servers that each want to handle events one or more times. The multicast
 * interface allows for low-level control of subscribe, resubscribe, and notification handling. The callback interface
 * mimics the {TextDocumentConnection}, but does not overwrite each callback with the next.
 *
 * **Note:** {onWillSaveTextDocumentWaitUntil} will NOT support multiple handlers. The last registrered is the one
 * providing the return value. This is due to multiple handlers would have to disabiguate which one gets to
 * return the actual response, without some sort of smart merging of the desired edits.
 *
 * @param connection A {TextDocumentConnection} to wrap with multicast events
 * @returns A wrapper around the {TextDocumentConnection} providing both a callback and a multicast interface
 */
export const observe = (
    connection: TextDocumentConnection
): { callbacks: TextDocumentConnection } & TextDocumentObservable => {
    const didChangeEvent = createMulticastEvent<DidChangeTextDocumentParams>()
    const didOpenEvent = createMulticastEvent<DidOpenTextDocumentParams>()
    const didCloseEvent = createMulticastEvent<DidCloseTextDocumentParams>()
    const willSaveEvent = createMulticastEvent<WillSaveTextDocumentParams>()
    const didSaveEvent = createMulticastEvent<DidSaveTextDocumentParams>()

    // Set up the actual LSP handlers to emit to our multicast events
    connection.onDidChangeTextDocument(didChangeEvent.emit)
    connection.onDidOpenTextDocument(didOpenEvent.emit)
    connection.onDidCloseTextDocument(didCloseEvent.emit)
    connection.onWillSaveTextDocument(willSaveEvent.emit)
    connection.onDidSaveTextDocument(didSaveEvent.emit)

    return {
        callbacks: {
            onDidChangeTextDocument: (handler: NotificationHandler<DidChangeTextDocumentParams>) => {
                return didChangeEvent.target.subscribe(handler)
            },
            onDidOpenTextDocument: (handler: NotificationHandler<DidOpenTextDocumentParams>) => {
                return didOpenEvent.target.subscribe(handler)
            },
            onDidCloseTextDocument: (handler: NotificationHandler<DidCloseTextDocumentParams>) => {
                return didCloseEvent.target.subscribe(handler)
            },
            onWillSaveTextDocument: (handler: NotificationHandler<WillSaveTextDocumentParams>) => {
                return willSaveEvent.target.subscribe(handler)
            },
            onDidSaveTextDocument: (handler: NotificationHandler<DidSaveTextDocumentParams>) => {
                return didSaveEvent.target.subscribe(handler)
            },
            onWillSaveTextDocumentWaitUntil: (
                handler: RequestHandler<WillSaveTextDocumentParams, TextEdit[] | undefined | null, void>
            ) => {
                return connection.onWillSaveTextDocumentWaitUntil(handler)
            },
        },

        onDidChangeTextDocument: didChangeEvent.target,
        onDidOpenTextDocument: didOpenEvent.target,
        onDidCloseTextDocument: didCloseEvent.target,
        onWillSaveTextDocument: willSaveEvent.target,
        onDidSaveTextDocument: didSaveEvent.target,
    }
}

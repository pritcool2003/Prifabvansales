const { Expo } = require('expo-server-sdk');

// Create a new Expo SDK client
const expo = new Expo();

/**
 * Send push notification to a single device
 * @param {string} pushToken - Expo push token
 * @param {string} title - Notification title
 * @param {string} body - Notification body
 * @param {object} data - Additional data
 */
async function sendPushNotification(pushToken, title, body, data = {}) {
    // Check that the token is valid
    if (!Expo.isExpoPushToken(pushToken)) {
        console.error(`Push token ${pushToken} is not a valid Expo push token`);
        return;
    }

    // Construct the message
    const message = {
        to: pushToken,
        sound: 'default',
        title,
        body,
        data,
        priority: 'high',
    };

    try {
        const ticket = await expo.sendPushNotificationsAsync([message]);
        console.log('Push notification sent:', ticket);
        return ticket;
    } catch (error) {
        console.error('Error sending push notification:', error);
        throw error;
    }
}

/**
 * Send push notifications to multiple devices
 * @param {Array<string>} pushTokens - Array of Expo push tokens
 * @param {string} title - Notification title
 * @param {string} body - Notification body
 * @param {object} data - Additional data
 */
async function sendBulkPushNotifications(pushTokens, title, body, data = {}) {
    // Filter valid tokens
    const validTokens = pushTokens.filter(token => Expo.isExpoPushToken(token));

    if (validTokens.length === 0) {
        console.warn('No valid push tokens provided');
        return;
    }

    // Construct messages
    const messages = validTokens.map(token => ({
        to: token,
        sound: 'default',
        title,
        body,
        data,
        priority: 'high',
    }));

    // Chunk messages (Expo recommends max 100 per request)
    const chunks = expo.chunkPushNotifications(messages);
    const tickets = [];

    try {
        for (const chunk of chunks) {
            const ticketChunk = await expo.sendPushNotificationsAsync(chunk);
            tickets.push(...ticketChunk);
        }

        console.log(`Sent ${tickets.length} push notifications`);
        return tickets;
    } catch (error) {
        console.error('Error sending bulk push notifications:', error);
        throw error;
    }
}

/**
 * Notify salesman about new order
 */
async function notifyNewOrder(salesmanPushToken, orderNumber, customerName) {
    return sendPushNotification(
        salesmanPushToken,
        'New Order Received',
        `Order ${orderNumber} from ${customerName}`,
        {
            type: 'new_order',
            orderNumber,
            customerName,
        }
    );
}

/**
 * Notify salesman about order status update
 */
async function notifyOrderStatusUpdate(salesmanPushToken, orderNumber, newStatus) {
    return sendPushNotification(
        salesmanPushToken,
        'Order Status Updated',
        `Order ${orderNumber} is now ${newStatus}`,
        {
            type: 'order_status_update',
            orderNumber,
            status: newStatus,
        }
    );
}

/**
 * Notify salesman about low stock
 */
async function notifyLowStock(salesmanPushToken, productName, currentStock) {
    return sendPushNotification(
        salesmanPushToken,
        'Low Stock Alert',
        `${productName} is running low (${currentStock} remaining)`,
        {
            type: 'low_stock',
            productName,
            currentStock,
        }
    );
}

/**
 * Notify all salesmen about important updates
 */
async function notifyAllSalesmen(pushTokens, title, body, data = {}) {
    return sendBulkPushNotifications(pushTokens, title, body, data);
}

module.exports = {
    sendPushNotification,
    sendBulkPushNotifications,
    notifyNewOrder,
    notifyOrderStatusUpdate,
    notifyLowStock,
    notifyAllSalesmen,
};

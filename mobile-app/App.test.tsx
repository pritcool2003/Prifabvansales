import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

console.log('🧪 [TEST-APP] TestApp module loaded');

export default function TestApp() {
    console.log('🧪 [TEST-APP] TestApp component rendering');

    return (
        <View style={styles.container}>
            <Text style={styles.text}>Mobile App Test - If you see this, React is working!</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: '#EFF6FF',
    },
    text: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#1E40AF',
    },
});

console.log('🧪 [TEST-APP] TestApp exported');

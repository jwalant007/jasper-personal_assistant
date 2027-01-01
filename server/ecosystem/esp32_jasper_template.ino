/*
 * J.A.S.P.E.R. OS — Sprint 06 ESP32 / ESP8266 MQTT Integration Template
 *
 * Security notes:
 *   - NEVER use default/hardcoded production credentials.
 *   - Use TLS (port 8883) with a verified CA certificate wherever supported.
 *   - Replace placeholders via build-time secrets or secure provisioning.
 */

#include <WiFi.h>
#include <PubSubClient.h>

const char* WIFI_SSID     = "REPLACE_WITH_WIFI_SSID";
const char* WIFI_PASSWORD = "REPLACE_WITH_WIFI_PASSWORD";
const char* MQTT_HOST     = "REPLACE_WITH_MQTT_BROKER_LAN_IP";
const int   MQTT_PORT     = 8883; // TLS recommended
const char* MQTT_USER     = "REPLACE_WITH_MQTT_USER";
const char* MQTT_PASS     = "REPLACE_WITH_MQTT_PASS";

const char* TOPIC_STATUS  = "jasper/esp32_node1/status";
const char* TOPIC_SENSOR  = "jasper/esp32_node1/temperature";

WiFiClient espClient;
PubSubClient client(espClient);

void connectMqtt() {
  while (!client.connected()) {
    if (client.connect("jasper_esp32_node1", MQTT_USER, MQTT_PASS)) {
      client.publish(TOPIC_STATUS, "{\"state\":\"online\"}", true);
    } else {
      delay(5000);
    }
  }
}

void setup() {
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) delay(500);
  client.setServer(MQTT_HOST, MQTT_PORT);
}

void loop() {
  if (!client.connected()) connectMqtt();
  client.loop();
  // Example sensor telemetry JSON: {"value":24.5,"unit":"C"}
  // client.publish(TOPIC_SENSOR, "{\"value\":24.5,\"unit\":\"C\"}");
  delay(10000);
}
